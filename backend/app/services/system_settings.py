"""Access helpers for database-backed system settings."""

import json
from collections.abc import Iterable
from dataclasses import dataclass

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
SANDBOX_MEMORY_LIMIT_MB_KEY = "sandbox_memory_limit_mb"
SANDBOX_CPU_LIMIT_KEY = "sandbox_cpu_limit"
SANDBOX_PIDS_LIMIT_KEY = "sandbox_pids_limit"
_MAX_MODEL_ALLOWED_ENDPOINTS = 100
_MAX_ENDPOINT_LENGTH = 2048
DEFAULT_INSTANT_ANALYSIS_MAX_CONCURRENT_PER_PROFILE = 1
MIN_INSTANT_ANALYSIS_MAX_CONCURRENT_PER_PROFILE = 1
MAX_INSTANT_ANALYSIS_MAX_CONCURRENT_PER_PROFILE = 20
# Defaults match SandboxSpec so a deployment without saved limits keeps its current behaviour.
DEFAULT_SANDBOX_MEMORY_LIMIT_MB = 1024
MIN_SANDBOX_MEMORY_LIMIT_MB = 256
MAX_SANDBOX_MEMORY_LIMIT_MB = 65536
DEFAULT_SANDBOX_CPU_LIMIT = 2.0
MIN_SANDBOX_CPU_LIMIT = 0.5
MAX_SANDBOX_CPU_LIMIT = 16.0
DEFAULT_SANDBOX_PIDS_LIMIT = 256
MIN_SANDBOX_PIDS_LIMIT = 32
MAX_SANDBOX_PIDS_LIMIT = 4096


@dataclass(frozen=True)
class SandboxResourceLimits:
    """Container limits applied when the next audit task starts its sandbox."""

    memory_limit_mb: int
    cpu_limit: float
    pids_limit: int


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


def normalize_sandbox_memory_limit_mb(value: object) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError("沙箱内存限额必须是 256 到 65536 之间的整数（MB）")
    if not (MIN_SANDBOX_MEMORY_LIMIT_MB <= value <= MAX_SANDBOX_MEMORY_LIMIT_MB):
        raise ValueError("沙箱内存限额必须在 256 到 65536 之间（MB）")
    return value


def normalize_sandbox_cpu_limit(value: object) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("沙箱 CPU 限额必须是 0.5 到 16 之间的数字")
    cpu = round(float(value), 2)
    if not (MIN_SANDBOX_CPU_LIMIT <= cpu <= MAX_SANDBOX_CPU_LIMIT):
        raise ValueError("沙箱 CPU 限额必须在 0.5 到 16 之间")
    return cpu


def normalize_sandbox_pids_limit(value: object) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError("沙箱进程数限额必须是 32 到 4096 之间的整数")
    if not (MIN_SANDBOX_PIDS_LIMIT <= value <= MAX_SANDBOX_PIDS_LIMIT):
        raise ValueError("沙箱进程数限额必须在 32 到 4096 之间")
    return value


def _parse_int_setting(value: object, default: int, minimum: int, maximum: int) -> int:
    if isinstance(value, int) and not isinstance(value, bool):
        parsed = value
    elif isinstance(value, str) and value.strip().isascii() and value.strip().isdigit():
        parsed = int(value.strip())
    else:
        return default
    return parsed if minimum <= parsed <= maximum else default


def _parse_float_setting(value: object, default: float, minimum: float, maximum: float) -> float:
    try:
        parsed = (
            float(value)
            if isinstance(value, (str, int, float)) and not isinstance(value, bool)
            else default
        )
    except ValueError:
        return default
    return round(parsed, 2) if minimum <= parsed <= maximum else default


async def get_sandbox_resource_limits(db: AsyncSession) -> SandboxResourceLimits:
    """Limits for the next sandbox a task starts; saved values fall back to the defaults."""

    async def stored(key: str) -> object:
        row = await db.get(SystemSetting, key)
        return getattr(row, "value", None) if row is not None else None

    return SandboxResourceLimits(
        memory_limit_mb=_parse_int_setting(
            await stored(SANDBOX_MEMORY_LIMIT_MB_KEY),
            DEFAULT_SANDBOX_MEMORY_LIMIT_MB,
            MIN_SANDBOX_MEMORY_LIMIT_MB,
            MAX_SANDBOX_MEMORY_LIMIT_MB,
        ),
        cpu_limit=_parse_float_setting(
            await stored(SANDBOX_CPU_LIMIT_KEY),
            DEFAULT_SANDBOX_CPU_LIMIT,
            MIN_SANDBOX_CPU_LIMIT,
            MAX_SANDBOX_CPU_LIMIT,
        ),
        pids_limit=_parse_int_setting(
            await stored(SANDBOX_PIDS_LIMIT_KEY),
            DEFAULT_SANDBOX_PIDS_LIMIT,
            MIN_SANDBOX_PIDS_LIMIT,
            MAX_SANDBOX_PIDS_LIMIT,
        ),
    )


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
    sandbox_memory_limit_mb: object | None = None,
    sandbox_cpu_limit: object | None = None,
    sandbox_pids_limit: object | None = None,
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
    # Validate every requested value before the first write so a rejected update changes nothing.
    normalized_sandbox_memory = (
        normalize_sandbox_memory_limit_mb(sandbox_memory_limit_mb)
        if sandbox_memory_limit_mb is not None
        else None
    )
    normalized_sandbox_cpu = (
        normalize_sandbox_cpu_limit(sandbox_cpu_limit) if sandbox_cpu_limit is not None else None
    )
    normalized_sandbox_pids = (
        normalize_sandbox_pids_limit(sandbox_pids_limit) if sandbox_pids_limit is not None else None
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
    if normalized_sandbox_memory is not None:
        await _set_int_setting(db, SANDBOX_MEMORY_LIMIT_MB_KEY, normalized_sandbox_memory)
    if normalized_sandbox_cpu is not None:
        await _set_json_setting(db, SANDBOX_CPU_LIMIT_KEY, normalized_sandbox_cpu)
    if normalized_sandbox_pids is not None:
        await _set_int_setting(db, SANDBOX_PIDS_LIMIT_KEY, normalized_sandbox_pids)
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
