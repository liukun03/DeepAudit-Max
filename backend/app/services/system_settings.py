"""Access helpers for database-backed system settings."""

import json
from collections.abc import Iterable

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.system_setting import SystemSetting
from app.services.llm.types import (
    set_runtime_allowed_endpoints,
    validate_model_allowlist_endpoint,
)

PUBLIC_REGISTRATION_ENABLED_KEY = "public_registration_enabled"
REGISTRATION_APPROVAL_REQUIRED_KEY = "registration_approval_required"
MODEL_ALLOWED_ENDPOINTS_KEY = "model_allowed_endpoints"
INSTANT_ANALYSIS_MAX_CONCURRENT_PER_PROFILE_KEY = "instant_analysis_max_concurrent_per_profile"
_MAX_MODEL_ALLOWED_ENDPOINTS = 100
_MAX_ENDPOINT_LENGTH = 2048
DEFAULT_INSTANT_ANALYSIS_MAX_CONCURRENT_PER_PROFILE = 1
MIN_INSTANT_ANALYSIS_MAX_CONCURRENT_PER_PROFILE = 1
MAX_INSTANT_ANALYSIS_MAX_CONCURRENT_PER_PROFILE = 20


def _parse_bool(value: object, default: bool) -> bool:
    if not isinstance(value, str):
        return default
    normalized = value.strip().lower()
    if normalized in {"1", "true", "yes", "on"}:
        return True
    if normalized in {"0", "false", "no", "off"}:
        return False
    return default


def normalize_instant_analysis_max_concurrent_per_profile(value: object) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError("即时分析并发数必须是 1 到 20 之间的整数")
    if not (
        MIN_INSTANT_ANALYSIS_MAX_CONCURRENT_PER_PROFILE
        <= value
        <= MAX_INSTANT_ANALYSIS_MAX_CONCURRENT_PER_PROFILE
    ):
        raise ValueError("即时分析并发数必须在 1 到 20 之间")
    return value


def _parse_instant_analysis_max_concurrent_per_profile(value: object) -> int:
    if not isinstance(value, str):
        return DEFAULT_INSTANT_ANALYSIS_MAX_CONCURRENT_PER_PROFILE
    normalized = value.strip()
    if not normalized or not normalized.isascii() or not normalized.isdigit():
        return DEFAULT_INSTANT_ANALYSIS_MAX_CONCURRENT_PER_PROFILE
    parsed = int(normalized)
    if not (
        MIN_INSTANT_ANALYSIS_MAX_CONCURRENT_PER_PROFILE
        <= parsed
        <= MAX_INSTANT_ANALYSIS_MAX_CONCURRENT_PER_PROFILE
    ):
        return DEFAULT_INSTANT_ANALYSIS_MAX_CONCURRENT_PER_PROFILE
    return parsed


async def get_public_registration_enabled(db: AsyncSession) -> bool:
    row = await db.get(SystemSetting, PUBLIC_REGISTRATION_ENABLED_KEY)
    value = getattr(row, "value", None) if row is not None else None
    return _parse_bool(value, settings.PUBLIC_REGISTRATION_ENABLED)


async def get_registration_approval_required(db: AsyncSession) -> bool:
    row = await db.get(SystemSetting, REGISTRATION_APPROVAL_REQUIRED_KEY)
    value = getattr(row, "value", None) if row is not None else None
    return _parse_bool(value, False)


async def get_instant_analysis_max_concurrent_per_profile(db: AsyncSession) -> int:
    row = await db.get(SystemSetting, INSTANT_ANALYSIS_MAX_CONCURRENT_PER_PROFILE_KEY)
    value = getattr(row, "value", None) if row is not None else None
    return _parse_instant_analysis_max_concurrent_per_profile(value)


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


async def _set_int_setting(db: AsyncSession, key: str, value: int) -> None:
    serialized = str(value)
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
    instant_analysis_max_concurrent_per_profile: object | None = None,
) -> list[str] | None:
    normalized_endpoints = (
        normalize_model_allowed_endpoints(model_allowed_endpoints)
        if model_allowed_endpoints is not None
        else None
    )
    normalized_instant_concurrency = (
        normalize_instant_analysis_max_concurrent_per_profile(
            instant_analysis_max_concurrent_per_profile
        )
        if instant_analysis_max_concurrent_per_profile is not None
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
    if normalized_instant_concurrency is not None:
        await _set_int_setting(
            db,
            INSTANT_ANALYSIS_MAX_CONCURRENT_PER_PROFILE_KEY,
            normalized_instant_concurrency,
        )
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


async def set_model_allowed_endpoints(db: AsyncSession, endpoints: Iterable[object]) -> list[str]:
    normalized = await set_system_settings(db, model_allowed_endpoints=endpoints)
    return normalized or []


async def set_public_registration_enabled(db: AsyncSession, enabled: bool) -> None:
    await set_registration_settings(db, public_registration_enabled=enabled)


async def set_registration_approval_required(db: AsyncSession, required: bool) -> None:
    await set_registration_settings(db, registration_approval_required=required)
