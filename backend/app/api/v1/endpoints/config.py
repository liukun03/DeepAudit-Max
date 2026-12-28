"""
用户配置API端点
"""

import json
import socket
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import AliasChoices, BaseModel, Field, field_validator, model_validator
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from app.api import deps
from app.core.config import OptionalTopP, settings
from app.core.encryption import (
    SENSITIVE_LLM_FIELDS,
    SENSITIVE_OTHER_FIELDS,
    decrypt_config,
    encrypt_config,
    without_embedding_key,
)
from app.core.permissions import is_system_admin
from app.db.session import get_db
from app.models.llm_config import LLMConfigProfile
from app.models.user import User
from app.models.user_config import UserConfig
from app.services.llm.config_profiles import (
    decrypt_profile_config,
    encrypt_profile_config,
    load_accessible_profiles,
    profile_accessible,
    serialize_llm_profile,
)
from app.services.llm.factory import NATIVE_ONLY_PROVIDERS, LLMFactory
from app.services.llm.model_discovery import fetch_provider_models, load_saved_llm_config
from app.services.llm.service import LLMService, _clean_api_key
from app.services.llm.types import (
    DEFAULT_BASE_URLS,
    EndpointPolicyError,
    LLMMessage,
    LLMProvider,
    LLMRequest,
    custom_endpoints_enabled,
    llm_error_status,
    normalize_model_base_url,
    parse_custom_headers,
    sanitized_llm_detail,
    trusted_model_endpoint,
)
from app.services.log_center import (
    config_diff,
    set_request_log_detail,
)
from app.services.system_settings import (
    get_enabled_engines,
    get_finding_translation_enabled,
    get_finding_translation_settings,
    get_instant_analysis_max_concurrent_per_profile,
    get_log_model_calls_enabled,
    get_log_retention_days,
    get_model_allowed_endpoints,
    get_public_registration_enabled,
    get_registration_approval_required,
    get_sandbox_resource_limits,
    load_runtime_log_settings,
    set_system_settings,
)

router = APIRouter()

ReasoningEffort = Literal["", "none", "low", "medium", "high", "xhigh", "max"]


def _header_string(value):
    headers = parse_custom_headers(value)
    return json.dumps(headers, ensure_ascii=False) if isinstance(value, dict) else value


class LLMConfigSchema(BaseModel):
    """LLM配置Schema"""

    llmProvider: str | None = None
    llmApiKey: str | None = None
    llmModel: str | None = None
    llmBaseUrl: str | None = None
    llmTimeout: int | None = None
    llmTemperature: float | None = None
    llmTopP: OptionalTopP = None
    llmMaxTokens: int | None = None
    llmCustomHeaders: str | None = None
    llmReasoningEffort: ReasoningEffort | None = None

    _check_headers = field_validator("llmCustomHeaders", mode="before")(_header_string)

    @field_validator("llmProvider")
    @classmethod
    def validate_provider(cls, value):
        return LLMService._parse_provider(value).value if value else value

    # Agent超时配置
    llmFirstTokenTimeout: int | None = None  # 首Token超时（秒）
    llmStreamTimeout: int | None = None  # 流式超时（秒）
    agentTimeout: int | None = None  # Agent总超时（秒）
    subAgentTimeout: int | None = None  # 子Agent超时（秒）
    toolTimeout: int | None = None  # 工具执行超时（秒）

    # 平台专用配置
    geminiApiKey: str | None = None
    openaiApiKey: str | None = None
    openrouterApiKey: str | None = None
    siliconflowApiKey: str | None = None
    xaiApiKey: str | None = None
    mistralApiKey: str | None = None
    groqApiKey: str | None = None
    togetherApiKey: str | None = None
    fireworksApiKey: str | None = None
    azureApiKey: str | None = None
    claudeApiKey: str | None = None
    qwenApiKey: str | None = None
    deepseekApiKey: str | None = None
    zhipuApiKey: str | None = None
    moonshotApiKey: str | None = None
    baiduApiKey: str | None = None
    minimaxApiKey: str | None = None
    doubaoApiKey: str | None = None
    ollamaBaseUrl: str | None = None

    @model_validator(mode="after")
    def normalize_endpoints(self):
        provider = LLMService._parse_provider(self.llmProvider) if self.llmProvider else None
        if self.llmBaseUrl is not None:
            self.llmBaseUrl = trusted_model_endpoint(self.llmBaseUrl, provider=provider)
        if self.ollamaBaseUrl:
            self.ollamaBaseUrl = trusted_model_endpoint(
                self.ollamaBaseUrl, provider=LLMProvider.OLLAMA
            )
        return self


class OtherConfigSchema(BaseModel):
    """其他配置Schema"""

    githubToken: str | None = None
    gitlabToken: str | None = None
    giteaToken: str | None = None
    bitbucketToken: str | None = None
    gitblitToken: str | None = None
    maxAnalyzeFiles: int | None = None
    llmConcurrency: int | None = None
    llmGapMs: int | None = None
    outputLanguage: str | None = None


class UserConfigRequest(BaseModel):
    """用户配置请求"""

    llmConfig: LLMConfigSchema | None = None
    otherConfig: OtherConfigSchema | None = None


class UserConfigResponse(BaseModel):
    """用户配置响应"""

    id: str
    user_id: str
    llmConfig: dict
    otherConfig: dict
    created_at: str
    updated_at: str | None = None
    hasEnvApiKey: bool = False
    envProvider: str = ""
    allowCustomEndpoints: bool = True

    class Config:
        from_attributes = True


def get_default_config() -> dict:
    """获取系统默认配置"""
    return {
        "llmConfig": {
            "llmProvider": settings.LLM_PROVIDER,
            **dict.fromkeys(SENSITIVE_LLM_FIELDS, ""),
            "llmModel": settings.LLM_MODEL or "",
            "llmBaseUrl": settings.LLM_BASE_URL or "",
            "llmTimeout": settings.LLM_TIMEOUT * 1000,  # 转换为毫秒
            "llmTemperature": settings.LLM_TEMPERATURE,
            "llmTopP": settings.LLM_TOP_P,
            "llmMaxTokens": settings.LLM_MAX_TOKENS,
            "llmReasoningEffort": settings.LLM_REASONING_EFFORT or "",
            # Agent超时配置（秒）
            "llmFirstTokenTimeout": getattr(settings, "LLM_FIRST_TOKEN_TIMEOUT", 30),
            "llmStreamTimeout": getattr(settings, "LLM_STREAM_TIMEOUT", 60),
            "agentTimeout": settings.AGENT_TIMEOUT_SECONDS,
            "subAgentTimeout": getattr(settings, "SUB_AGENT_TIMEOUT_SECONDS", 600),
            "toolTimeout": getattr(settings, "TOOL_TIMEOUT_SECONDS", 60),
            # 平台专用配置
            "ollamaBaseUrl": settings.OLLAMA_BASE_URL or "http://localhost:11434/v1",
        },
        "otherConfig": {
            **dict.fromkeys(SENSITIVE_OTHER_FIELDS, ""),
            "maxAnalyzeFiles": settings.MAX_ANALYZE_FILES,
            "llmConcurrency": settings.LLM_CONCURRENCY,
            "llmGapMs": settings.LLM_GAP_MS,
            "outputLanguage": settings.OUTPUT_LANGUAGE,
        },
    }


def _env_metadata(llm_config: dict) -> dict:
    try:
        provider = LLMService._parse_provider(
            llm_config.get("llmProvider") or settings.LLM_PROVIDER
        )
        has_env_key = provider == LLMProvider.OLLAMA or bool(LLMService.env_api_key(provider))
    except ValueError:
        # A legacy row with an unknown provider must still be editable.
        has_env_key = False
    return {
        "hasEnvApiKey": has_env_key,
        "envProvider": settings.LLM_PROVIDER,
        "allowCustomEndpoints": custom_endpoints_enabled(),
    }


def _merge_llm_defaults(defaults: dict, saved: dict) -> dict:
    merged = {**defaults, **saved}
    if saved.get("llmTopP") in (None, ""):
        merged["llmTopP"] = defaults["llmTopP"]
    provider = merged.get("llmProvider") or settings.LLM_PROVIDER
    try:
        same_provider = LLMService._parse_provider(provider) == LLMService._parse_provider(
            settings.LLM_PROVIDER
        )
    except ValueError:
        same_provider = False
    if not same_provider:
        merged["llmBaseUrl"] = saved.get("llmBaseUrl") or ""
        merged["llmModel"] = saved.get("llmModel") or ""
    return merged


@router.get("/defaults")
async def get_default_config_endpoint(db: AsyncSession = Depends(get_db)) -> Any:
    """获取系统默认配置（无需认证）"""
    public_registration = settings.PUBLIC_REGISTRATION_ENABLED
    registration_approval = False
    finding_translation_enabled = False
    if db is not None and hasattr(db, "get"):
        public_registration = await get_public_registration_enabled(db)
        registration_approval = await get_registration_approval_required(db)
        finding_translation_enabled = await get_finding_translation_enabled(db)
    return {
        **get_default_config(),
        "publicRegistrationEnabled": public_registration,
        "registrationApprovalRequired": registration_approval,
        "findingTranslationEnabled": finding_translation_enabled,
    }


@router.get("/features")
async def get_public_features(db: AsyncSession = Depends(get_db)) -> Any:
    """Public feature flags needed by regular users (no authentication)."""
    return {
        "findingTranslationEnabled": await get_finding_translation_enabled(db),
        "enabledEngines": await get_enabled_engines(db),
    }


class SystemSettingsResponse(BaseModel):
    publicRegistrationEnabled: bool
    registrationApprovalRequired: bool
    modelAllowedEndpoints: list[str]
    enabledEngines: list[str]
    instantAnalysisMaxConcurrentPerProfile: int
    sandboxMemoryLimitMb: int
    sandboxCpuLimit: float
    sandboxPidsLimit: int
    findingTranslationEnabled: bool
    findingTranslationLlmConfigId: str
    logModelCallsEnabled: bool = True
    logRetentionDays: int = 30


class SystemSettingsUpdate(BaseModel):
    publicRegistrationEnabled: bool | None = Field(
        None,
        validation_alias=AliasChoices("publicRegistrationEnabled", "public_registration_enabled"),
    )
    registrationApprovalRequired: bool | None = Field(
        None,
        validation_alias=AliasChoices(
            "registrationApprovalRequired", "registration_approval_required"
        ),
    )
    modelAllowedEndpoints: list[str] | None = Field(
        None,
        validation_alias=AliasChoices("modelAllowedEndpoints", "model_allowed_endpoints"),
    )
    enabledEngines: Any = Field(
        None,
        validation_alias=AliasChoices("enabledEngines", "enabled_engines"),
    )
    instantAnalysisMaxConcurrentPerProfile: Any = Field(
        None,
        validation_alias=AliasChoices(
            "instantAnalysisMaxConcurrentPerProfile",
            "instant_analysis_max_concurrent_per_profile",
        ),
    )
    sandboxMemoryLimitMb: Any = Field(
        None,
        validation_alias=AliasChoices("sandboxMemoryLimitMb", "sandbox_memory_limit_mb"),
    )
    sandboxCpuLimit: Any = Field(
        None,
        validation_alias=AliasChoices("sandboxCpuLimit", "sandbox_cpu_limit"),
    )
    sandboxPidsLimit: Any = Field(
        None,
        validation_alias=AliasChoices("sandboxPidsLimit", "sandbox_pids_limit"),
    )
    findingTranslationEnabled: bool | None = Field(
        None,
        validation_alias=AliasChoices("findingTranslationEnabled", "finding_translation_enabled"),
    )
    findingTranslationLlmConfigId: Any = Field(
        None,
        validation_alias=AliasChoices(
            "findingTranslationLlmConfigId", "finding_translation_llm_config_id"
        ),
    )
    logModelCallsEnabled: bool | None = Field(
        None,
        validation_alias=AliasChoices("logModelCallsEnabled", "log_model_calls_enabled"),
    )
    logRetentionDays: Any = Field(
        None,
        validation_alias=AliasChoices("logRetentionDays", "log_retention_days"),
    )


@router.get("/system-settings", response_model=SystemSettingsResponse)
async def get_system_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_admin),
) -> Any:
    """获取系统级运行配置（仅管理员）。"""
    sandbox_limits = await get_sandbox_resource_limits(db)
    translation_enabled, translation_config_id = await get_finding_translation_settings(db)
    return SystemSettingsResponse(
        publicRegistrationEnabled=await get_public_registration_enabled(db),
        registrationApprovalRequired=await get_registration_approval_required(db),
        modelAllowedEndpoints=await get_model_allowed_endpoints(db),
        enabledEngines=await get_enabled_engines(db),
        instantAnalysisMaxConcurrentPerProfile=(
            await get_instant_analysis_max_concurrent_per_profile(db)
        ),
        sandboxMemoryLimitMb=sandbox_limits.memory_limit_mb,
        sandboxCpuLimit=sandbox_limits.cpu_limit,
        sandboxPidsLimit=sandbox_limits.pids_limit,
        findingTranslationEnabled=translation_enabled,
        findingTranslationLlmConfigId=translation_config_id,
        logModelCallsEnabled=await get_log_model_calls_enabled(db),
        logRetentionDays=await get_log_retention_days(db),
    )


@router.put("/system-settings", response_model=SystemSettingsResponse)
async def update_system_settings(
    config_in: SystemSettingsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_admin),
    request: Request = None,
) -> Any:
    """更新系统级运行配置（仅管理员）。"""
    before_settings = SystemSettingsResponse(
        publicRegistrationEnabled=await get_public_registration_enabled(db),
        registrationApprovalRequired=await get_registration_approval_required(db),
        modelAllowedEndpoints=await get_model_allowed_endpoints(db),
        enabledEngines=await get_enabled_engines(db),
        instantAnalysisMaxConcurrentPerProfile=(
            await get_instant_analysis_max_concurrent_per_profile(db)
        ),
        sandboxMemoryLimitMb=(await get_sandbox_resource_limits(db)).memory_limit_mb,
        sandboxCpuLimit=(await get_sandbox_resource_limits(db)).cpu_limit,
        sandboxPidsLimit=(await get_sandbox_resource_limits(db)).pids_limit,
        findingTranslationEnabled=(await get_finding_translation_settings(db))[0],
        findingTranslationLlmConfigId=(await get_finding_translation_settings(db))[1],
        logModelCallsEnabled=await get_log_model_calls_enabled(db),
        logRetentionDays=await get_log_retention_days(db),
    )
    public_registration = config_in.publicRegistrationEnabled
    if public_registration is None:
        public_registration = await get_public_registration_enabled(db)
    registration_approval = config_in.registrationApprovalRequired
    if registration_approval is None:
        registration_approval = await get_registration_approval_required(db)
    model_allowed_endpoints = config_in.modelAllowedEndpoints
    if model_allowed_endpoints is None:
        model_allowed_endpoints = await get_model_allowed_endpoints(db)
    instant_concurrency = config_in.instantAnalysisMaxConcurrentPerProfile
    if instant_concurrency is None:
        instant_concurrency = await get_instant_analysis_max_concurrent_per_profile(db)
    translation_config_id = None
    if "findingTranslationLlmConfigId" in config_in.model_fields_set:
        raw_translation_config = config_in.findingTranslationLlmConfigId
        translation_config_id = "" if raw_translation_config is None else raw_translation_config
    try:
        model_allowed_endpoints = await set_system_settings(
            db,
            public_registration_enabled=public_registration,
            registration_approval_required=registration_approval,
            model_allowed_endpoints=model_allowed_endpoints,
            instant_analysis_max_concurrent_per_profile=instant_concurrency,
            sandbox_memory_limit_mb=config_in.sandboxMemoryLimitMb,
            sandbox_cpu_limit=config_in.sandboxCpuLimit,
            sandbox_pids_limit=config_in.sandboxPidsLimit,
            finding_translation_enabled=config_in.findingTranslationEnabled,
            finding_translation_llm_config_id=translation_config_id,
            enabled_engines=config_in.enabledEngines,
            log_model_calls_enabled=config_in.logModelCallsEnabled,
            log_retention_days=config_in.logRetentionDays,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    await load_runtime_log_settings(db)
    instant_concurrency = await get_instant_analysis_max_concurrent_per_profile(db)
    # Sandboxes already running keep their limits; the next task reads the saved values.
    sandbox_limits = await get_sandbox_resource_limits(db)
    translation_enabled, translation_config_id = await get_finding_translation_settings(db)
    from app.services.instant_analysis import instant_analysis_queue

    instant_analysis_queue.notify_settings_changed()
    after_settings = SystemSettingsResponse(
        publicRegistrationEnabled=public_registration,
        registrationApprovalRequired=registration_approval,
        modelAllowedEndpoints=model_allowed_endpoints or [],
        enabledEngines=await get_enabled_engines(db),
        instantAnalysisMaxConcurrentPerProfile=instant_concurrency,
        sandboxMemoryLimitMb=sandbox_limits.memory_limit_mb,
        sandboxCpuLimit=sandbox_limits.cpu_limit,
        sandboxPidsLimit=sandbox_limits.pids_limit,
        findingTranslationEnabled=translation_enabled,
        findingTranslationLlmConfigId=translation_config_id,
        logModelCallsEnabled=await get_log_model_calls_enabled(db),
        logRetentionDays=await get_log_retention_days(db),
    )
    changes = config_diff(before_settings.model_dump(), after_settings.model_dump())
    if changes:
        set_request_log_detail(request, {"changes": changes})
    return after_settings


@router.get("/me", response_model=UserConfigResponse)
async def get_my_config(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
) -> Any:
    """获取当前用户的配置（合并用户配置和系统默认配置）"""
    result = await db.execute(select(UserConfig).where(UserConfig.user_id == current_user.id))
    config = result.scalar_one_or_none()

    # 获取系统默认配置
    default_config = get_default_config()

    if not config:
        print(f"[Config] 用户 {current_user.id} 没有保存的配置，返回默认配置")
        # 返回系统默认配置
        return UserConfigResponse(
            id="",
            user_id=current_user.id,
            llmConfig=default_config["llmConfig"],
            otherConfig=default_config["otherConfig"],
            created_at="",
            **_env_metadata(default_config["llmConfig"]),
        )

    # 合并用户配置和默认配置（用户配置优先）
    user_llm_config = json.loads(config.llm_config) if config.llm_config else {}
    user_other_config = json.loads(config.other_config) if config.other_config else {}

    # 解密敏感字段
    user_llm_config = decrypt_config(user_llm_config, SENSITIVE_LLM_FIELDS)
    user_other_config = decrypt_config(user_other_config, SENSITIVE_OTHER_FIELDS)

    merged_llm_config = _merge_llm_defaults(default_config["llmConfig"], user_llm_config)
    merged_other_config = {
        **default_config["otherConfig"],
        **without_embedding_key(user_other_config),
    }

    return UserConfigResponse(
        id=config.id,
        user_id=config.user_id,
        llmConfig=merged_llm_config,
        **_env_metadata(merged_llm_config),
        otherConfig=merged_other_config,
        created_at=config.created_at.isoformat() if config.created_at else "",
        updated_at=config.updated_at.isoformat() if config.updated_at else None,
    )


@router.put("/me", response_model=UserConfigResponse)
async def update_my_config(
    config_in: UserConfigRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
) -> Any:
    """更新当前用户的配置"""
    result = await db.execute(select(UserConfig).where(UserConfig.user_id == current_user.id))
    config = result.scalar_one_or_none()

    # 准备要保存的配置数据（加密敏感字段）
    llm_data = config_in.llmConfig.model_dump(exclude_none=True) if config_in.llmConfig else {}
    other_data = (
        config_in.otherConfig.model_dump(exclude_none=True) if config_in.otherConfig else {}
    )

    # 加密敏感字段
    llm_data_encrypted = encrypt_config(llm_data, SENSITIVE_LLM_FIELDS)
    other_data_encrypted = encrypt_config(other_data, SENSITIVE_OTHER_FIELDS)

    if not config:
        # 创建新配置
        config = UserConfig(
            user_id=current_user.id,
            llm_config=json.dumps(llm_data_encrypted),
            other_config=json.dumps(other_data_encrypted),
        )
        db.add(config)
    else:
        # 更新现有配置
        if config_in.llmConfig:
            existing_llm = json.loads(config.llm_config) if config.llm_config else {}
            # 先解密现有数据，再合并新数据，最后加密
            existing_llm = decrypt_config(existing_llm, SENSITIVE_LLM_FIELDS)
            if (
                "llmTopP" in config_in.llmConfig.model_fields_set
                and config_in.llmConfig.llmTopP is None
            ):
                existing_llm.pop("llmTopP", None)
            existing_llm.update(llm_data)  # 使用未加密的新数据合并
            config.llm_config = json.dumps(encrypt_config(existing_llm, SENSITIVE_LLM_FIELDS))

        if config_in.otherConfig:
            existing_other = json.loads(config.other_config) if config.other_config else {}
            # 先解密现有数据，再合并新数据，最后加密
            existing_other = decrypt_config(existing_other, SENSITIVE_OTHER_FIELDS)
            existing_other.update(other_data)  # 使用未加密的新数据合并
            config.other_config = json.dumps(encrypt_config(existing_other, SENSITIVE_OTHER_FIELDS))

    await db.commit()
    await db.refresh(config)

    # 获取系统默认配置并合并（与 get_my_config 保持一致）
    default_config = get_default_config()
    user_llm_config = json.loads(config.llm_config) if config.llm_config else {}
    user_other_config = json.loads(config.other_config) if config.other_config else {}

    # 解密后返回给前端
    user_llm_config = decrypt_config(user_llm_config, SENSITIVE_LLM_FIELDS)
    user_other_config = decrypt_config(user_other_config, SENSITIVE_OTHER_FIELDS)

    merged_llm_config = _merge_llm_defaults(default_config["llmConfig"], user_llm_config)
    merged_other_config = {
        **default_config["otherConfig"],
        **without_embedding_key(user_other_config),
    }

    return UserConfigResponse(
        id=config.id,
        user_id=config.user_id,
        llmConfig=merged_llm_config,
        **_env_metadata(merged_llm_config),
        otherConfig=merged_other_config,
        created_at=config.created_at.isoformat() if config.created_at else "",
        updated_at=config.updated_at.isoformat() if config.updated_at else None,
    )


@router.delete("/me")
async def delete_my_config(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
) -> Any:
    """删除当前用户的配置（恢复为默认）"""
    result = await db.execute(select(UserConfig).where(UserConfig.user_id == current_user.id))
    config = result.scalar_one_or_none()

    if config:
        await db.delete(config)
        await db.commit()

    return {"message": "配置已删除"}


# ==================== 多模型配置管理 ====================


class LLMConfigProfileCreate(BaseModel):
    """创建模型配置"""

    name: str
    llmConfig: LLMConfigSchema
    isEnabled: bool = Field(True, validation_alias=AliasChoices("isEnabled", "is_enabled"))
    isPublic: bool = Field(False, validation_alias=AliasChoices("isPublic", "is_public"))
    isDefault: bool = Field(False, validation_alias=AliasChoices("isDefault", "is_default"))

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        name = (value or "").strip()
        if not name:
            raise ValueError("配置名称不能为空")
        if len(name) > 100:
            raise ValueError("配置名称不能超过100个字符")
        return name


class LLMConfigProfileUpdate(BaseModel):
    """更新模型配置"""

    name: str | None = None
    llmConfig: LLMConfigSchema | None = None
    isEnabled: bool | None = Field(None, validation_alias=AliasChoices("isEnabled", "is_enabled"))
    isPublic: bool | None = Field(None, validation_alias=AliasChoices("isPublic", "is_public"))
    isDefault: bool | None = Field(None, validation_alias=AliasChoices("isDefault", "is_default"))

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        name = value.strip()
        if not name:
            raise ValueError("配置名称不能为空")
        if len(name) > 100:
            raise ValueError("配置名称不能超过100个字符")
        return name


async def _owned_profile_or_raise(
    db: AsyncSession, profile_id: str, user: User
) -> LLMConfigProfile:
    profile = await db.get(LLMConfigProfile, profile_id)
    if profile is None:
        raise HTTPException(status_code=404, detail="模型配置不存在")
    if profile.owner_id != user.id:
        raise HTTPException(status_code=403, detail="无权修改该模型配置")
    return profile


@router.get("/llm-configs")
async def list_llm_configs(
    enabled_only: bool = False,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
) -> Any:
    """列出当前用户可见的模型配置（自己的与公开的）。"""
    profiles = await load_accessible_profiles(db, current_user.id)
    if enabled_only:
        profiles = [profile for profile in profiles if profile.is_enabled]
    return {"configs": [serialize_llm_profile(profile, current_user.id) for profile in profiles]}


@router.post("/llm-configs")
async def create_llm_config(
    config_in: LLMConfigProfileCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
) -> Any:
    """创建一份新的模型配置。"""
    if config_in.isDefault and not config_in.isEnabled:
        raise HTTPException(status_code=400, detail="默认模型配置必须启用")
    if config_in.isPublic and not is_system_admin(current_user):
        raise HTTPException(status_code=403, detail="仅管理员可发布公开模型配置")
    existing_profiles = (
        (
            await db.execute(
                select(LLMConfigProfile).where(LLMConfigProfile.owner_id == current_user.id)
            )
        )
        .scalars()
        .all()
    )
    make_default = config_in.isDefault or (not existing_profiles and config_in.isEnabled)
    if make_default and existing_profiles:
        await db.execute(
            update(LLMConfigProfile)
            .where(LLMConfigProfile.owner_id == current_user.id)
            .values(is_default=False)
        )
    llm_data = config_in.llmConfig.model_dump(exclude_none=True)
    profile = LLMConfigProfile(
        owner_id=current_user.id,
        name=config_in.name,
        llm_config=encrypt_profile_config(llm_data),
        is_enabled=config_in.isEnabled,
        is_public=config_in.isPublic,
        is_default=make_default,
    )
    db.add(profile)
    await db.commit()
    await db.refresh(profile)
    return serialize_llm_profile(profile, current_user.id)


@router.put("/llm-configs/{profile_id}")
async def update_llm_config(
    profile_id: str,
    config_in: LLMConfigProfileUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
) -> Any:
    """更新自己的模型配置。"""
    profile = await _owned_profile_or_raise(db, profile_id, current_user)
    is_admin = is_system_admin(current_user)
    if config_in.isPublic is True and not is_admin:
        raise HTTPException(status_code=403, detail="仅管理员可发布公开模型配置")
    if config_in.name is not None:
        profile.name = config_in.name
    if config_in.isEnabled is not None:
        profile.is_enabled = config_in.isEnabled
    if config_in.isPublic is not None:
        profile.is_public = config_in.isPublic
    elif not is_admin:
        profile.is_public = False
    if config_in.isDefault is True:
        resulting_enabled = (
            config_in.isEnabled if config_in.isEnabled is not None else profile.is_enabled
        )
        if not resulting_enabled:
            raise HTTPException(status_code=400, detail="默认模型配置必须启用")
        await db.execute(
            update(LLMConfigProfile)
            .where(
                LLMConfigProfile.owner_id == current_user.id,
                LLMConfigProfile.id != profile.id,
            )
            .values(is_default=False)
        )
        profile.is_default = True
    elif config_in.isDefault is False:
        profile.is_default = False
    elif config_in.isEnabled is False and profile.is_default:
        profile.is_default = False
    if config_in.llmConfig is not None:
        existing = decrypt_profile_config(profile)
        incoming = config_in.llmConfig.model_dump(exclude_none=True)
        if (
            "llmTopP" in config_in.llmConfig.model_fields_set
            and config_in.llmConfig.llmTopP is None
        ):
            existing.pop("llmTopP", None)
        existing.update(incoming)
        profile.llm_config = encrypt_profile_config(existing)
    await db.commit()
    await db.refresh(profile)
    return serialize_llm_profile(profile, current_user.id)


@router.delete("/llm-configs/{profile_id}")
async def delete_llm_config(
    profile_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
) -> Any:
    """删除自己的模型配置。"""
    profile = await _owned_profile_or_raise(db, profile_id, current_user)
    was_default = bool(profile.is_default)
    await db.delete(profile)
    await db.flush()
    if was_default:
        remaining = (
            (
                await db.execute(
                    select(LLMConfigProfile)
                    .where(LLMConfigProfile.owner_id == current_user.id)
                    .order_by(
                        LLMConfigProfile.is_enabled.desc(),
                        LLMConfigProfile.created_at.desc(),
                    )
                )
            )
            .scalars()
            .all()
        )
        if remaining:
            remaining[0].is_default = True
    await db.commit()
    return {"message": "模型配置已删除"}


class LLMModelsRequest(BaseModel):
    """获取可用模型列表请求"""

    provider: str
    apiKey: str | None = ""
    baseUrl: str | None = None
    customHeaders: str | None = None
    configId: str | None = Field(
        None,
        validation_alias=AliasChoices(
            "configId", "llmConfigId", "llm_config_id", "profileId", "profile_id"
        ),
    )

    _check_headers = field_validator("customHeaders", mode="before")(_header_string)

    @model_validator(mode="after")
    def normalize_endpoint(self):
        # Normalize valid URLs for provider-aware handling, but defer endpoint
        # policy validation to the endpoint handler so users receive structured
        # diagnostics instead of an opaque HTTP 422 response.
        if not self.baseUrl:
            return self
        try:
            provider = LLMService._parse_provider(self.provider)
        except ValueError:
            provider = None
        try:
            self.baseUrl = normalize_model_base_url(self.baseUrl, provider)
        except ValueError:
            # Keep the raw value; the endpoint will return an invalid_config
            # diagnostic instead of failing request deserialization.
            pass
        return self


class LLMModelsResponse(BaseModel):
    """可用模型列表响应"""

    success: bool
    message: str
    models: list[str] = []


@router.post("/llm-models", response_model=LLMModelsResponse)
async def list_llm_models(
    request: LLMModelsRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
) -> Any:
    """从所选 LLM 提供商拉取当前凭据可用的模型列表。"""
    try:
        try:
            provider = LLMService._parse_provider(request.provider)
        except ValueError:
            return LLMModelsResponse(
                success=False, message=f"不支持的LLM提供商: {request.provider}"
            )

        saved_llm_config: dict[str, Any] = {}
        if request.configId:
            profile = await db.get(LLMConfigProfile, request.configId)
            if profile is None:
                raise HTTPException(status_code=404, detail="模型配置不存在")
            if not profile_accessible(profile, current_user.id):
                raise HTTPException(status_code=403, detail="无权使用该模型配置")
            saved_llm_config = decrypt_profile_config(profile)
        else:
            try:
                saved_llm_config = await load_saved_llm_config(db, current_user.id)
            except Exception:
                saved_llm_config = {}

        validated_base_url = trusted_model_endpoint(request.baseUrl, provider=provider)

        effective = saved_llm_config.copy()
        saved_provider = effective.get("llmProvider") or settings.LLM_PROVIDER
        try:
            same_provider = provider == LLMService._parse_provider(saved_provider)
        except ValueError:
            same_provider = False
        if not same_provider:
            for field in ("llmApiKey", "llmModel", "llmBaseUrl", "llmCustomHeaders"):
                effective.pop(field, None)
        effective["llmProvider"] = provider.value
        if _clean_api_key(request.apiKey):
            effective["llmApiKey"] = request.apiKey
        for field, value in (
            ("llmBaseUrl", validated_base_url),
            ("llmCustomHeaders", request.customHeaders),
        ):
            if value is not None:
                effective[field] = value
        config = LLMService({"llmConfig": effective}).config
        secrets = (config.api_key, *config.custom_headers.values())
        try:
            models = await fetch_provider_models(config)
        except Exception as exc:
            if provider in {LLMProvider.BAIDU, LLMProvider.MINIMAX, LLMProvider.DOUBAO}:
                fallback = LLMFactory.get_available_models(provider)
                if fallback:
                    return LLMModelsResponse(
                        success=True,
                        models=fallback,
                        message=f"使用内置模型列表 ({len(fallback)})",
                    )
            detail = sanitized_llm_detail(str(exc), *secrets)
            if not detail:
                detail = "无法获取模型列表，请检查网络或服务地址"
            return LLMModelsResponse(success=False, message=detail)
        if not models:
            return LLMModelsResponse(success=False, message="未获取到可用模型")
        return LLMModelsResponse(
            success=True, models=models, message=f"获取到 {len(models)} 个模型"
        )
    except HTTPException:
        raise
    except Exception as exc:
        detail = sanitized_llm_detail(str(exc), request.apiKey or "")
        return LLMModelsResponse(success=False, message=detail or "获取模型列表失败")


class LLMTestRequest(BaseModel):
    """LLM测试请求"""

    provider: str
    apiKey: str | None = ""
    model: str | None = None
    baseUrl: str | None = None
    reasoningEffort: ReasoningEffort | None = None
    topP: OptionalTopP = None
    customHeaders: str | None = None
    configId: str | None = Field(
        None,
        validation_alias=AliasChoices(
            "configId", "llmConfigId", "llm_config_id", "profileId", "profile_id"
        ),
    )

    _check_headers = field_validator("customHeaders", mode="before")(_header_string)

    @model_validator(mode="after")
    def normalize_endpoint(self):
        # Normalize valid URLs for provider-aware handling, but defer endpoint
        # policy validation to the endpoint handler so users receive structured
        # diagnostics instead of an opaque HTTP 422 response.
        if not self.baseUrl:
            return self
        try:
            provider = LLMService._parse_provider(self.provider)
        except ValueError:
            provider = None
        try:
            self.baseUrl = normalize_model_base_url(self.baseUrl, provider)
        except ValueError:
            # Keep the raw value; the endpoint will return an invalid_config
            # diagnostic instead of failing request deserialization.
            pass
        return self


class LLMTestResponse(BaseModel):
    """LLM测试响应"""

    success: bool
    message: str
    model: str | None = None
    response: str | None = None
    # 调试信息
    debug: dict | None = None


@router.post("/test-llm", response_model=LLMTestResponse)
async def test_llm_connection(
    request: LLMTestRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
) -> Any:
    """测试LLM连接是否正常"""
    import time

    start_time = time.time()

    # 获取用户保存的配置
    result = await db.execute(select(UserConfig).where(UserConfig.user_id == current_user.id))
    user_config_record = result.scalar_one_or_none()

    # 解析用户配置
    saved_llm_config = {}
    saved_other_config = {}
    if user_config_record and user_config_record.other_config:
        saved_other_config = decrypt_config(
            json.loads(user_config_record.other_config), SENSITIVE_OTHER_FIELDS
        )
    if request.configId:
        profile = await db.get(LLMConfigProfile, request.configId)
        if profile is None:
            raise HTTPException(status_code=404, detail="模型配置不存在")
        if not profile_accessible(profile, current_user.id):
            raise HTTPException(status_code=403, detail="无权使用该模型配置")
        saved_llm_config = decrypt_profile_config(profile)
    elif user_config_record and user_config_record.llm_config:
        saved_llm_config = decrypt_config(
            json.loads(user_config_record.llm_config), SENSITIVE_LLM_FIELDS
        )

    # 从保存的配置中获取参数（用于调试显示）
    saved_timeout_ms = saved_llm_config.get("llmTimeout", settings.LLM_TIMEOUT * 1000)
    saved_temperature = saved_llm_config.get("llmTemperature", settings.LLM_TEMPERATURE)
    saved_max_tokens = saved_llm_config.get("llmMaxTokens", settings.LLM_MAX_TOKENS)
    saved_concurrency = saved_other_config.get("llmConcurrency", settings.LLM_CONCURRENCY)
    saved_gap_ms = saved_other_config.get("llmGapMs", settings.LLM_GAP_MS)
    saved_max_files = saved_other_config.get("maxAnalyzeFiles", settings.MAX_ANALYZE_FILES)
    saved_output_lang = saved_other_config.get("outputLanguage", settings.OUTPUT_LANGUAGE)

    debug_info = {
        "provider": request.provider,
        "model_requested": request.model,
        "base_url_requested": request.baseUrl,
        "api_key_length": len(request.apiKey) if request.apiKey else 0,
        # 用户保存的配置参数
        "saved_config": {
            "timeout_ms": saved_timeout_ms,
            "temperature": saved_temperature,
            "max_tokens": saved_max_tokens,
            "concurrency": saved_concurrency,
            "gap_ms": saved_gap_ms,
            "max_analyze_files": saved_max_files,
            "output_language": saved_output_lang,
        },
    }

    secrets = (request.apiKey,)
    try:
        try:
            provider = LLMService._parse_provider(request.provider)
        except ValueError:
            debug_info["error_type"] = "unsupported_provider"
            return LLMTestResponse(
                success=False, message=f"不支持的LLM提供商: {request.provider}", debug=debug_info
            )

        validated_base_url = trusted_model_endpoint(request.baseUrl, provider=provider)

        effective = saved_llm_config.copy()
        saved_provider = effective.get("llmProvider") or settings.LLM_PROVIDER
        try:
            same_provider = provider == LLMService._parse_provider(saved_provider)
        except ValueError:
            same_provider = False
        if not same_provider:
            for field in ("llmApiKey", "llmModel", "llmBaseUrl", "llmCustomHeaders"):
                effective.pop(field, None)
        effective["llmProvider"] = provider.value
        if _clean_api_key(request.apiKey):
            effective["llmApiKey"] = request.apiKey
        if "topP" in request.model_fields_set:
            effective["llmTopP"] = request.topP
        for field, value in (
            ("llmModel", request.model),
            ("llmBaseUrl", validated_base_url),
            ("llmReasoningEffort", request.reasoningEffort),
            ("llmCustomHeaders", request.customHeaders),
        ):
            if value is not None:
                effective[field] = value
        config = LLMService({"llmConfig": effective}).config
        secrets = (config.api_key, *config.custom_headers.values())
        model = config.model
        test_max_tokens = config.max_tokens
        adapter = LLMFactory._instantiate_adapter(config)
        debug_info.update(
            model_used=model,
            base_url_used=config.base_url or DEFAULT_BASE_URLS[provider],
            is_native_adapter=provider in NATIVE_ONLY_PROVIDERS,
            adapter_type=type(adapter).__name__,
            test_params={
                "timeout": config.timeout,
                "temperature": config.temperature,
                "max_tokens": test_max_tokens,
            },
        )
        if hasattr(adapter, "_litellm_model"):
            debug_info["litellm_model"] = adapter._litellm_model
        test_request = LLMRequest(
            messages=[LLMMessage(role="user", content="Say 'Hello' in one word.")],
            temperature=config.temperature,
            top_p=config.top_p,
            max_tokens=test_max_tokens,
            reasoning_effort=config.reasoning_effort,
            custom_headers=config.custom_headers,
        )

        print("[LLM Test] 发送测试请求...")
        try:
            response = await adapter.complete(test_request)
        finally:
            await adapter.close()

        elapsed_time = time.time() - start_time
        debug_info["elapsed_time_ms"] = round(elapsed_time * 1000, 2)

        # 验证响应内容
        if response and response.finish_reason == "length":
            debug_info["finish_reason"] = "length"
            return LLMTestResponse(
                success=True,
                model=model,
                debug=debug_info,
                message=f"连接成功，模型达到 {test_max_tokens} tokens 输出上限",
            )
        if not response or not response.content:
            debug_info["error_type"] = "empty_response"
            debug_info["raw_response"] = str(response) if response else None
            print(f"[LLM Test] 空响应: {response}")
            return LLMTestResponse(
                success=False, message="LLM 返回空响应，请检查 API Key 和配置", debug=debug_info
            )

        debug_info["response_length"] = len(response.content)
        debug_info["usage"] = {
            "prompt_tokens": getattr(response, "prompt_tokens", None),
            "completion_tokens": getattr(response, "completion_tokens", None),
            "total_tokens": getattr(response, "total_tokens", None),
        }

        print(f"[LLM Test] 成功! 响应: {response.content[:50]}... 耗时: {elapsed_time:.2f}s")

        return LLMTestResponse(
            success=True,
            message=f"连接成功 ({elapsed_time:.2f}s)",
            model=model,
            response=response.content[:100] if response.content else None,
            debug=debug_info,
        )

    except EndpointPolicyError as e:
        elapsed_time = time.time() - start_time
        error_msg = sanitized_llm_detail(str(e), *secrets)
        debug_info.update(
            {
                "elapsed_time_ms": round(elapsed_time * 1000, 2),
                "error_type": type(e).__name__,
                "error_category": "endpoint_blocked",
                "policy_reason": e.reason,
                "error_message": error_msg,
            }
        )
        print(f"[LLM Test] 端点策略拦截 ({e.reason}): {error_msg}")
        return LLMTestResponse(success=False, message=error_msg, debug=debug_info)
    except Exception as e:
        elapsed_time = time.time() - start_time
        error_msg = sanitized_llm_detail(str(e), *secrets)
        error_type = type(e).__name__
        detail = sanitized_llm_detail(getattr(e, "api_response", None), *secrets)
        status = llm_error_status(e)
        lower_msg = f"{error_msg} {detail}".lower()

        debug_info["elapsed_time_ms"] = round(elapsed_time * 1000, 2)
        debug_info["error_type"] = error_type
        debug_info["error_message"] = error_msg

        # 提取 LLMError 中的 api_response
        if detail:
            debug_info["api_response"] = detail
        if hasattr(e, "status_code") and e.status_code:
            debug_info["status_code"] = e.status_code

        print(f"[LLM Test] 失败: {error_type}: {error_msg}")

        # 提供更友好的错误信息
        friendly_message = error_msg

        # 优先检查余额不足（因为某些 API 用 429 表示余额不足）
        if status == 402 or (status is None and "402" in error_msg):
            friendly_message = "账户余额不足或配额已用尽，请充值后重试"
            debug_info["error_category"] = "insufficient_balance"
        elif status == 401 or (status is None and "401" in error_msg):
            friendly_message = "API Key 无效或已过期，请检查后重试"
            debug_info["error_category"] = "auth_invalid_key"
        elif status == 403 or (status is None and "403" in error_msg):
            friendly_message = "无权访问该模型，请检查 API Key 权限"
            debug_info["error_category"] = "permission_denied"
        elif status == 429 or (status is None and "429" in error_msg):
            friendly_message = "API 请求频率超限，请稍后重试"
            debug_info["error_category"] = "rate_limit"
        elif "authentication" in error_msg.lower():
            friendly_message = "认证失败，请检查 API Key 是否正确"
            debug_info["error_category"] = "auth_failed"
        elif isinstance(e, socket.gaierror) or any(
            token in lower_msg
            for token in (
                "name or service not known",
                "nodename nor servname",
                "getaddrinfo failed",
                "temporary failure in name resolution",
            )
        ):
            friendly_message = "无法解析 API 服务域名，请检查 API Base URL 拼写或网络 DNS 配置"
            debug_info["error_category"] = "dns_error"
        elif isinstance(e, ValueError):
            debug_info["error_category"] = "invalid_config"
        elif "timeout" in error_msg.lower():
            friendly_message = "连接超时，请检查网络或 API 地址是否正确"
            debug_info["error_category"] = "timeout"
        elif "connection" in error_msg.lower() or "connect" in error_msg.lower():
            friendly_message = "无法连接到 API 服务，请检查网络或 API 地址"
            debug_info["error_category"] = "connection"
        elif "rate" in error_msg.lower() and "limit" in error_msg.lower():
            friendly_message = "API 请求频率超限，请稍后重试"
            debug_info["error_category"] = "rate_limit"
        elif status == 404 or (
            "model" in lower_msg
            and any(
                token in lower_msg
                for token in ("not found", "does not exist", "not_found", "unknown model")
            )
        ):
            friendly_message = f"模型 '{debug_info.get('model_used', 'unknown')}' 不存在或无权访问"
            debug_info["error_category"] = "model_not_found"
        else:
            debug_info["error_category"] = "unknown"

        if detail and detail not in friendly_message:
            friendly_message += f"（上游返回: {detail}）"
        return LLMTestResponse(success=False, message=friendly_message, debug=debug_info)


@router.get("/llm-providers")
async def get_llm_providers() -> Any:
    """获取支持的LLM提供商列表"""
    catalog = {
        LLMProvider.OPENAI: ("OpenAI", "international"),
        LLMProvider.CLAUDE: ("Anthropic Claude", "international"),
        LLMProvider.GEMINI: ("Google Gemini", "international"),
        LLMProvider.XAI: ("xAI", "international"),
        LLMProvider.MISTRAL: ("Mistral AI", "international"),
        LLMProvider.AZURE: ("Azure OpenAI / AI Foundry", "international"),
        LLMProvider.OPENROUTER: ("OpenRouter", "aggregator"),
        LLMProvider.SILICONFLOW: ("SiliconFlow", "aggregator"),
        LLMProvider.GROQ: ("Groq", "aggregator"),
        LLMProvider.TOGETHER: ("Together AI", "aggregator"),
        LLMProvider.FIREWORKS: ("Fireworks AI", "aggregator"),
        LLMProvider.DEEPSEEK: ("DeepSeek", "china"),
        LLMProvider.QWEN: ("Qwen", "china"),
        LLMProvider.ZHIPU: ("Zhipu AI", "china"),
        LLMProvider.MOONSHOT: ("Moonshot AI", "china"),
        LLMProvider.BAIDU: ("Baidu", "china"),
        LLMProvider.MINIMAX: ("MiniMax", "china"),
        LLMProvider.DOUBAO: ("Doubao", "china"),
        LLMProvider.OLLAMA: ("Ollama", "local"),
        LLMProvider.OPENAI_COMPATIBLE: ("Custom OpenAI-compatible relay", "custom"),
    }
    return {
        "providers": [
            {
                "id": provider.value,
                "name": name,
                "category": category,
                "adapter": "native" if provider in NATIVE_ONLY_PROVIDERS else "litellm",
                "defaultModel": LLMFactory.get_default_model(provider),
                "models": LLMFactory.get_available_models(provider),
                "defaultBaseUrl": DEFAULT_BASE_URLS[provider],
                "requiresApiKey": provider != LLMProvider.OLLAMA,
                "requiresBaseUrl": provider in {LLMProvider.OPENAI_COMPATIBLE, LLMProvider.AZURE},
                "supportsReasoningEffort": provider not in NATIVE_ONLY_PROVIDERS,
            }
            for provider, (name, category) in catalog.items()
        ]
    }
