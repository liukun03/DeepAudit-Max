"""Access control and resolution helpers for multi-profile LLM configurations."""

from __future__ import annotations

import json
from typing import Any

from sqlalchemy import case, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.encryption import SENSITIVE_LLM_FIELDS, decrypt_config, encrypt_config
from app.models.llm_config import LLMConfigProfile
from app.models.user_config import UserConfig


class LLMConfigAccessError(Exception):
    """Raised when a requested LLM configuration cannot be used by a user."""

    def __init__(self, detail: str, status_code: int = 400):
        super().__init__(detail)
        self.detail = detail
        self.status_code = status_code


def decrypt_profile_config(profile: LLMConfigProfile) -> dict[str, Any]:
    try:
        raw = json.loads(profile.llm_config or "{}")
    except (TypeError, ValueError):
        raw = {}
    if not isinstance(raw, dict):
        raw = {}
    return decrypt_config(raw, SENSITIVE_LLM_FIELDS)


def encrypt_profile_config(config: dict[str, Any]) -> str:
    return json.dumps(encrypt_config(config, SENSITIVE_LLM_FIELDS))


def redact_llm_config(config: dict[str, Any]) -> dict[str, Any]:
    redacted = dict(config)
    for field in SENSITIVE_LLM_FIELDS:
        if field in redacted:
            redacted[field] = ""
    return redacted


def has_llm_secret(config: dict[str, Any]) -> bool:
    return any(bool(config.get(field)) for field in SENSITIVE_LLM_FIELDS)


def profile_accessible(profile: LLMConfigProfile, user_id: str | None) -> bool:
    if not user_id:
        return bool(profile.is_public)
    return profile.owner_id == user_id or bool(profile.is_public)


def serialize_llm_profile(profile: LLMConfigProfile, user_id: str) -> dict[str, Any]:
    decrypted = decrypt_profile_config(profile)
    is_owner = profile.owner_id == user_id
    return {
        "id": profile.id,
        "name": profile.name,
        "owner_id": profile.owner_id,
        "isOwner": is_owner,
        "isEnabled": bool(profile.is_enabled),
        "isPublic": bool(profile.is_public),
        "isDefault": bool(getattr(profile, "is_default", False)),
        "llmConfig": decrypted if is_owner else redact_llm_config(decrypted),
        "hasApiKey": has_llm_secret(decrypted),
        "created_at": profile.created_at.isoformat() if profile.created_at else "",
        "updated_at": profile.updated_at.isoformat() if profile.updated_at else None,
    }


async def load_accessible_profiles(db: AsyncSession, user_id: str) -> list[LLMConfigProfile]:
    result = await db.execute(
        select(LLMConfigProfile)
        .where(
            or_(
                LLMConfigProfile.owner_id == user_id,
                LLMConfigProfile.is_public.is_(True),
            )
        )
        .order_by(
            case((LLMConfigProfile.owner_id == user_id, 0), else_=1),
            LLMConfigProfile.is_default.desc(),
            LLMConfigProfile.created_at.desc(),
        )
    )
    rows = result.scalars().all()
    return list(rows) if rows is not None else []


async def load_legacy_llm_config(db: AsyncSession, user_id: str) -> dict[str, Any]:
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


async def load_legacy_other_config(db: AsyncSession, user_id: str) -> dict[str, Any]:
    from app.core.encryption import SENSITIVE_OTHER_FIELDS

    result = await db.execute(select(UserConfig).where(UserConfig.user_id == user_id))
    row = result.scalar_one_or_none()
    if row is None or not getattr(row, "other_config", None):
        return {}
    try:
        raw = json.loads(row.other_config)
    except (TypeError, ValueError):
        return {}
    if not isinstance(raw, dict):
        return {}
    return decrypt_config(raw, SENSITIVE_OTHER_FIELDS)


def _select_default_from(profiles: list[LLMConfigProfile], user_id: str) -> LLMConfigProfile | None:
    enabled = [profile for profile in profiles if profile.is_enabled]
    own = [profile for profile in enabled if profile.owner_id == user_id]
    if own:
        return next((profile for profile in own if profile.is_default), own[0])
    public = [profile for profile in enabled if profile.is_public]
    if not public:
        return None
    return next((profile for profile in public if profile.is_default), public[0])


async def find_default_profile(db: AsyncSession, user_id: str) -> LLMConfigProfile | None:
    profiles = await load_accessible_profiles(db, user_id)
    if not profiles:
        return None
    return _select_default_from(profiles, user_id)


async def resolve_llm_config(
    db: AsyncSession,
    user_id: str,
    profile_id: str | None = None,
    *,
    require_enabled: bool = True,
) -> tuple[dict[str, Any], str | None]:
    if profile_id:
        profile = await db.get(LLMConfigProfile, profile_id)
        if profile is None:
            raise LLMConfigAccessError("模型配置不存在", status_code=404)
        if not profile_accessible(profile, user_id):
            raise LLMConfigAccessError("无权使用该模型配置", status_code=403)
        if require_enabled and not profile.is_enabled:
            raise LLMConfigAccessError("该模型配置未启用", status_code=400)
        return decrypt_profile_config(profile), profile.id

    profiles = await load_accessible_profiles(db, user_id)
    if profiles:
        chosen = _select_default_from(profiles, user_id)
        if chosen is not None:
            return decrypt_profile_config(chosen), chosen.id
        return {}, None

    # Users created before multi-profile configurations keep working from their legacy row.
    return await load_legacy_llm_config(db, user_id), None


async def load_user_config_dict_with_profile(
    db: AsyncSession,
    user_id: str,
    profile_id: str | None = None,
    *,
    require_enabled: bool = True,
) -> tuple[dict[str, Any], str | None]:
    """Resolve a user config together with the model profile it resolved to."""
    llm_config, resolved_profile_id = await resolve_llm_config(
        db, user_id, profile_id, require_enabled=require_enabled
    )
    other_config = await load_legacy_other_config(db, user_id)
    return (
        {"llmConfig": llm_config, "otherConfig": other_config},
        resolved_profile_id,
    )


async def load_user_config_dict(
    db: AsyncSession,
    user_id: str,
    profile_id: str | None = None,
    *,
    require_enabled: bool = True,
) -> dict[str, Any]:
    bundle, _ = await load_user_config_dict_with_profile(
        db, user_id, profile_id, require_enabled=require_enabled
    )
    return bundle


async def load_frozen_user_config_dict(
    db: AsyncSession,
    user_id: str,
    profile_id: str | None,
) -> dict[str, Any]:
    """Load a config fixed at submission time without falling back to other profiles."""
    if profile_id is None:
        llm_config = await load_legacy_llm_config(db, user_id)
    else:
        llm_config, _ = await resolve_llm_config(db, user_id, profile_id, require_enabled=True)
    other_config = await load_legacy_other_config(db, user_id)
    return {"llmConfig": llm_config, "otherConfig": other_config}
