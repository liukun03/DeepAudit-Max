"""Fetch available model identifiers from a configured provider endpoint."""

from __future__ import annotations

import json
from typing import Any

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.encryption import SENSITIVE_LLM_FIELDS, decrypt_config
from app.models.user_config import UserConfig

from .base_adapter import model_http_client
from .types import DEFAULT_BASE_URLS, LLMConfig, LLMProvider, normalize_model_base_url


def _base_url(config: LLMConfig) -> str:
    base_url = config.base_url or DEFAULT_BASE_URLS.get(config.provider)
    if not base_url:
        raise ValueError("请输入提供商的 Base URL")
    return normalize_model_base_url(base_url, config.provider)


def _models_endpoint(config: LLMConfig) -> str:
    base_url = _base_url(config)
    return f"{base_url}/models"


def _model_headers(config: LLMConfig) -> dict[str, str]:
    headers = dict(config.custom_headers or {})
    if config.api_key:
        if config.provider == LLMProvider.CLAUDE:
            headers.setdefault("x-api-key", config.api_key)
        elif config.provider == LLMProvider.GEMINI:
            headers.setdefault("x-goog-api-key", config.api_key)
        elif config.provider == LLMProvider.AZURE:
            headers.setdefault("api-key", config.api_key)
        else:
            headers.setdefault("Authorization", f"Bearer {config.api_key}")
    if config.provider == LLMProvider.CLAUDE:
        headers.setdefault("anthropic-version", "2023-06-01")
    return headers


def _extract_model_ids(payload: Any, provider: LLMProvider) -> list[str]:
    raw_items: list[Any] = []
    if isinstance(payload, list):
        raw_items = payload
    elif isinstance(payload, dict):
        for key in ("data", "models", "result", "items"):
            value = payload.get(key)
            if isinstance(value, list):
                raw_items = value
                break

    models: list[str] = []
    seen: set[str] = set()
    for item in raw_items:
        if isinstance(item, str):
            model_id = item
        elif isinstance(item, dict):
            model_id = (
                item.get("id") or item.get("name") or item.get("model") or item.get("model_name")
            )
        else:
            continue
        if not isinstance(model_id, str):
            continue
        model_id = model_id.strip()
        if provider == LLMProvider.GEMINI and model_id.startswith("models/"):
            model_id = model_id[len("models/") :]
        if not model_id or model_id in seen:
            continue
        seen.add(model_id)
        models.append(model_id)
    return sorted(models, key=str.lower)


def _extract_error_detail(response: httpx.Response) -> str | None:
    try:
        payload = response.json()
    except ValueError:
        return None
    if not isinstance(payload, dict):
        return None

    for key in ("msg", "message", "detail"):
        value = payload.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()

    error = payload.get("error")
    if isinstance(error, str) and error.strip():
        return error.strip()
    if isinstance(error, dict):
        value = error.get("message")
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


async def fetch_provider_models(config: LLMConfig) -> list[str]:
    """Query the provider's model listing endpoint using its effective credentials."""
    base_url = _base_url(config)
    url = f"{base_url}/models"
    timeout = min(float(config.timeout or 30), 30.0)
    async with model_http_client(base_url, timeout, provider=config.provider) as client:
        response = await client.get(url, headers=_model_headers(config))
        if response.is_error:
            detail = _extract_error_detail(response)
            if detail:
                raise ValueError(detail)
        response.raise_for_status()
        try:
            payload = response.json()
        except ValueError as exc:
            raise ValueError("模型列表接口返回了无效的 JSON") from exc
    return _extract_model_ids(payload, config.provider)


async def load_saved_llm_config(db: AsyncSession, user_id: str) -> dict[str, Any]:
    from sqlalchemy.future import select

    result = await db.execute(select(UserConfig).where(UserConfig.user_id == user_id))
    row = result.scalar_one_or_none()
    if row is None or not getattr(row, "llm_config", None):
        return {}
    try:
        raw = json.loads(row.llm_config)
    except (TypeError, ValueError):
        return {}
    if not isinstance(raw, dict):
        return {}
    return decrypt_config(raw, SENSITIVE_LLM_FIELDS)
