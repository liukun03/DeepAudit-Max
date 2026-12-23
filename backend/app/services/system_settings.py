"""Access helpers for database-backed system settings."""

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.system_setting import SystemSetting

PUBLIC_REGISTRATION_ENABLED_KEY = "public_registration_enabled"
REGISTRATION_APPROVAL_REQUIRED_KEY = "registration_approval_required"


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


async def _set_bool_setting(db: AsyncSession, key: str, enabled: bool) -> None:
    value = "true" if enabled else "false"
    row = await db.get(SystemSetting, key)
    if row is None:
        db.add(SystemSetting(key=key, value=value))
    else:
        row.value = value


async def set_registration_settings(
    db: AsyncSession,
    *,
    public_registration_enabled: bool | None = None,
    registration_approval_required: bool | None = None,
) -> None:
    if public_registration_enabled is not None:
        await _set_bool_setting(db, PUBLIC_REGISTRATION_ENABLED_KEY, public_registration_enabled)
    if registration_approval_required is not None:
        await _set_bool_setting(
            db, REGISTRATION_APPROVAL_REQUIRED_KEY, registration_approval_required
        )
    await db.commit()


async def set_public_registration_enabled(db: AsyncSession, enabled: bool) -> None:
    await set_registration_settings(db, public_registration_enabled=enabled)


async def set_registration_approval_required(db: AsyncSession, required: bool) -> None:
    await set_registration_settings(db, registration_approval_required=required)
