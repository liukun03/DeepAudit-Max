"""Access helpers for database-backed system settings."""

import json
from collections.abc import Iterable

from app.core.config import settings
from app.models.system_setting import SystemSetting
from app.services.llm.types import (
    set_runtime_allowed_endpoints,
    validate_model_allowlist_endpoint,
)
from sqlalchemy.ext.asyncio import AsyncSession

PUBLIC_REGISTRATION_ENABLED_KEY = "public_registration_enabled"
REGISTRATION_APPROVAL_REQUIRED_KEY = "registration_approval_required"
MODEL_ALLOWED_ENDPOINTS_KEY = "model_allowed_endpoints"
_MAX_MODEL_ALLOWED_ENDPOINTS = 100
_MAX_ENDPOINT_LENGTH = 2048


def _parse_bool(value: object, default: bool) -> bool:
    if not isinstance(value, str):
        return default
    normalized = value.strip().lower()
    if normalized in {"1", "true", "yes", "on"}:
        return True
    if normalized in {"0", "false", "no", "off"}:
        return False
    return default


async def get_public_registration_enabled(db: AsyncSession) -> bool:
    row = await db.get(SystemSetting, PUBLIC_REGISTRATION_ENABLED_KEY)
    value = getattr(row, "value", None) if row is not None else None
    return _parse_bool(value, settings.PUBLIC_REGISTRATION_ENABLED)


async def get_registration_approval_required(db: AsyncSession) -> bool:
    row = await db.get(SystemSetting, REGISTRATION_APPROVAL_REQUIRED_KEY)
    value = getattr(row, "value", None) if row is not None else None
    return _parse_bool(value, False)


def _dedupe_endpoints(entries: Iterable[str]) -> list[str]:
    endpoints: list[str] = []
    seen: set[str] = set()
    for entry in entries:
        if entry not in seen:
            endpoints.append(entry)
            seen.add(entry)
    return endpoints


def normalize_model_allowed_endpoints(entries: Iterable[object]) -> list[str]:
    if isinstance(entries, (str, bytes)):
        raise ValueError("模型服务白名单必须是地址列表")
    normalized: list[str] = []
    for index, raw in enumerate(entries, start=1):
        if not isinstance(raw, str) or not raw.strip():
            raise ValueError(f"第 {index} 个模型服务地址不能为空")
        value = raw.strip()
        if len(value) > _MAX_ENDPOINT_LENGTH:
            raise ValueError(f"第 {index} 个模型服务地址过长")
        normalized.append(validate_model_allowlist_endpoint(value))
    normalized = _dedupe_endpoints(normalized)
    if len(normalized) > _MAX_MODEL_ALLOWED_ENDPOINTS:
        raise ValueError(f"模型服务白名单最多允许 {_MAX_MODEL_ALLOWED_ENDPOINTS} 个地址")
    return normalized


def _parse_model_allowed_endpoints(value: object) -> list[str]:
    if not isinstance(value, str) or not value.strip():
        return []
    try:
        data = json.loads(value)
    except (TypeError, ValueError):
        return []
    if not isinstance(data, list):
        return []
    endpoints: list[str] = []
    for item in data:
        if not isinstance(item, str) or not item.strip():
            continue
        try:
            endpoint = validate_model_allowlist_endpoint(item.strip())
        except ValueError:
            continue
        if len(endpoint) <= _MAX_ENDPOINT_LENGTH:
            endpoints.append(endpoint)
    return _dedupe_endpoints(endpoints)[: _MAX_MODEL_ALLOWED_ENDPOINTS + 1]


async def get_model_allowed_endpoints(db: AsyncSession) -> list[str]:
    row = await db.get(SystemSetting, MODEL_ALLOWED_ENDPOINTS_KEY)
    value = getattr(row, "value", None) if row is not None else None
    endpoints = _parse_model_allowed_endpoints(value)
    if len(endpoints) > _MAX_MODEL_ALLOWED_ENDPOINTS:
        endpoints = endpoints[:_MAX_MODEL_ALLOWED_ENDPOINTS]
    return endpoints


async def load_runtime_model_allowed_endpoints(db: AsyncSession) -> list[str]:
    endpoints = await get_model_allowed_endpoints(db)
    set_runtime_allowed_endpoints(endpoints)
    return endpoints


async def _set_bool_setting(db: AsyncSession, key: str, enabled: bool) -> None:
    value = "true" if enabled else "false"
    row = await db.get(SystemSetting, key)
    if row is None:
        db.add(SystemSetting(key=key, value=value))
    else:
        row.value = value


async def _set_json_setting(db: AsyncSession, key: str, value: object) -> None:
    serialized = json.dumps(value, ensure_ascii=False)
    row = await db.get(SystemSetting, key)
    if row is None:
        db.add(SystemSetting(key=key, value=serialized))
    else:
        row.value = serialized


async def set_system_settings(
    db: AsyncSession,
    *,
    public_registration_enabled: bool | None = None,
    registration_approval_required: bool | None = None,
    model_allowed_endpoints: Iterable[object] | None = None,
) -> list[str] | None:
    normalized_endpoints = (
        normalize_model_allowed_endpoints(model_allowed_endpoints)
        if model_allowed_endpoints is not None
        else None
    )
    if public_registration_enabled is not None:
        await _set_bool_setting(db, PUBLIC_REGISTRATION_ENABLED_KEY, public_registration_enabled)
    if registration_approval_required is not None:
        await _set_bool_setting(
            db, REGISTRATION_APPROVAL_REQUIRED_KEY, registration_approval_required
        )
    if normalized_endpoints is not None:
        await _set_json_setting(db, MODEL_ALLOWED_ENDPOINTS_KEY, normalized_endpoints)
    await db.commit()
    if normalized_endpoints is not None:
        set_runtime_allowed_endpoints(normalized_endpoints)
    return normalized_endpoints


async def set_registration_settings(
    db: AsyncSession,
    *,
    public_registration_enabled: bool | None = None,
    registration_approval_required: bool | None = None,
) -> None:
    await set_system_settings(
        db,
        public_registration_enabled=public_registration_enabled,
        registration_approval_required=registration_approval_required,
    )


async def set_model_allowed_endpoints(
    db: AsyncSession, endpoints: Iterable[object]
) -> list[str]:
    normalized = await set_system_settings(db, model_allowed_endpoints=endpoints)
    return normalized or []


async def set_public_registration_enabled(db: AsyncSession, enabled: bool) -> None:
    await set_registration_settings(db, public_registration_enabled=enabled)


async def set_registration_approval_required(db: AsyncSession, required: bool) -> None:
    await set_registration_settings(db, registration_approval_required=required)
