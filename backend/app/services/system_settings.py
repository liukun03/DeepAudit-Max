"""Access helpers for database-backed system settings."""

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.system_setting import SystemSetting

PUBLIC_REGISTRATION_ENABLED_KEY = "public_registration_enabled"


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


async def set_public_registration_enabled(db: AsyncSession, enabled: bool) -> None:
    value = "true" if enabled else "false"
    row = await db.get(SystemSetting, PUBLIC_REGISTRATION_ENABLED_KEY)
    if row is None:
        db.add(SystemSetting(key=PUBLIC_REGISTRATION_ENABLED_KEY, value=value))
    else:
        row.value = value
    await db.commit()
