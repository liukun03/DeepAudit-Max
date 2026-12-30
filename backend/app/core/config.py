from typing import Annotated, Literal

from pydantic import BeforeValidator, EmailStr, Field, SecretStr, field_validator, validator
from pydantic_settings import BaseSettings

OptionalTopP = Annotated[
    float | None,
    Field(ge=0, le=1),
    BeforeValidator(lambda value: None if value == "" else value),
]


class Settings(BaseSettings):
    PROJECT_NAME: str = "DEEPAUDIT"
    API_V1_STR: str = "/api/v1"

    # SECURITY
    SECRET_KEY: str = Field(repr=False)
    ENCRYPTION_KEYS: str = Field(default="", repr=False)
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 8  # 8 days
    LOGIN_RATE_LIMIT_MAX_ATTEMPTS: int = Field(default=10, gt=0)
    LOGIN_RATE_LIMIT_WINDOW_SECONDS: int = Field(default=300, gt=0)

    PUBLIC_REGISTRATION_ENABLED: bool = True
    BOOTSTRAP_ADMIN_EMAIL: EmailStr | None = None
    BOOTSTRAP_ADMIN_PASSWORD: SecretStr | None = None

    @field_validator("SECRET_KEY")
    @classmethod
    def validate_secret_key(cls, value: str) -> str:
        key = value.strip()
        if len(key.encode("utf-8")) < 32 or key.lower() in {
            "changethis_in_production_to_a_long_random_string",
            "your-super-secret-key-change-this-in-production",
            "your-random-secret-key-at-least-32-characters",
        }:
            raise ValueError(
                "Set SECRET_KEY to a deployment-specific random secret of at least 32 bytes. "
                "Generate one with openssl rand -hex 32."
            )
        return value

    @field_validator("BOOTSTRAP_ADMIN_EMAIL", mode="before")
    @classmethod
    def empty_bootstrap_email_means_unset(cls, value):
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @field_validator("BOOTSTRAP_ADMIN_PASSWORD", mode="before")
    @classmethod
    def empty_bootstrap_password_means_unset(cls, value):
        if isinstance(value, SecretStr):
            value = value.get_secret_value()
        if isinstance(value, str) and not value.strip():
            return None
        return value

    # POSTGRES
    POSTGRES_SERVER: str = "db"
    POSTGRES_USER: str = "postgres"
    POSTGRES_PASSWORD: str = "postgres"
    POSTGRES_DB: str = "deepaudit"
    DATABASE_URL: str | None = None

    # Database pool (per container process)
    DB_POOL_SIZE: int = Field(default=5, ge=1)
    DB_MAX_OVERFLOW: int = Field(default=10, ge=0)
    DB_POOL_RECYCLE_SECONDS: int = Field(default=1800, ge=0)

    # Deployment / task execution
    TASK_EXECUTION_MODE: Literal["embedded", "queue"] = "embedded"
    WORKER_CONCURRENCY: int = Field(default=2, ge=1, le=64)
    # 预留交互式槽位（仅消费即时分析），避免长审计任务占满槽位
    WORKER_INTERACTIVE_CONCURRENCY: int = Field(default=1, ge=0, le=64)
    WORKER_POLL_INTERVAL_SECONDS: float = Field(default=1.0, gt=0, le=60)
    # 租约过期后允许的最大尝试次数与重试退避
    WORKER_MAX_ATTEMPTS: int = Field(default=2, ge=1, le=10)
    WORKER_RETRY_BACKOFF_SECONDS: float = Field(default=5.0, ge=0, le=600)
    # Worker 崩溃后是否自动续跑 Agent 审计任务（否则保留人工断点续跑）
    WORKER_AUTO_RETRY_AGENT: bool = True
    WORKER_LEASE_SECONDS: int = Field(default=120, ge=10, le=3600)
    WORKER_HEARTBEAT_SECONDS: int = Field(default=15, ge=1, le=300)
    WORKER_SHUTDOWN_TIMEOUT_SECONDS: int = Field(default=45, ge=0, le=600)
    WORKER_HEARTBEAT_PATH: str = "/tmp/deepaudit-worker-heartbeat"

    # Browser access policy. Same-origin deployments (Vite proxy / nginx proxy) need no entries.
    CORS_ALLOWED_ORIGINS: str = ""

    # Sandbox resource cleanup
    SANDBOX_ORPHAN_CLEANUP_INTERVAL_SECONDS: int = Field(default=3600, ge=0)
    SANDBOX_ORPHAN_MAX_AGE_SECONDS: int = Field(default=86400, ge=60)

    # Optional history retention for terminal tasks (0 disables automatic deletion)
    TASK_EVENT_RETENTION_DAYS: int = Field(default=0, ge=0)
    TASK_CHECKPOINT_RETENTION_DAYS: int = Field(default=0, ge=0)
    TASK_RETENTION_INTERVAL_SECONDS: int = Field(default=3600, ge=0)

    # Shared Redis (pub/sub for events/control in queue mode; optional in embedded mode)
    REDIS_URL: str | None = None
    REDIS_PASSWORD: str | None = None

    @validator("DATABASE_URL", pre=True)
    def assemble_db_connection(cls, v: str | None, values: dict[str, any]) -> str:
        if isinstance(v, str):
            return v
        return str(
            f"postgresql+asyncpg://{values.get('POSTGRES_USER')}:{values.get('POSTGRES_PASSWORD')}@{values.get('POSTGRES_SERVER')}/{values.get('POSTGRES_DB')}"
        )

    # LLM配置
    LLM_PROVIDER: str = "openai"
    LLM_API_KEY: str | None = None
    LLM_MODEL: str | None = None  # 不指定时使用provider的默认模型
    LLM_REASONING_EFFORT: str | None = None
    # Historical assistant reasoning_content replay policy: auto | keep | drop | recent
    LLM_REASONING_HISTORY_POLICY: str = "auto"
    ALLOW_CUSTOM_MODEL_ENDPOINTS: bool = True
    MODEL_ALLOWED_ENDPOINTS: str = ""
    LLM_BASE_URL: str | None = None  # 自定义API端点（如中转站）
    LLM_TIMEOUT: int = 150  # 超时时间（秒）
    LLM_TEMPERATURE: float = 0.1
    LLM_TOP_P: OptionalTopP = None
    LLM_MAX_TOKENS: int = 4096

    # Agent 流式超时配置（秒）
    LLM_FIRST_TOKEN_TIMEOUT: int = 30  # 等待首个Token的超时时间
    LLM_STREAM_TIMEOUT: int = 60  # 流式输出中两个Token之间的超时时间
    SUB_AGENT_TIMEOUT_SECONDS: int = 600  # 子Agent超时时间（10分钟）
    TOOL_TIMEOUT_SECONDS: int = 60  # 工具执行默认超时时间

    # 各LLM提供商的API Key配置（兼容单独配置）
    OPENAI_API_KEY: str | None = None
    OPENROUTER_API_KEY: str | None = None
    XAI_API_KEY: str | None = None
    MISTRAL_API_KEY: str | None = None
    SILICONFLOW_API_KEY: str | None = None
    GROQ_API_KEY: str | None = None
    TOGETHER_API_KEY: str | None = None
    FIREWORKS_API_KEY: str | None = None
    AZURE_API_KEY: str | None = None
    OPENAI_BASE_URL: str | None = None
    GEMINI_API_KEY: str | None = None
    CLAUDE_API_KEY: str | None = None
    QWEN_API_KEY: str | None = None
    DEEPSEEK_API_KEY: str | None = None
    ZHIPU_API_KEY: str | None = None
    MOONSHOT_API_KEY: str | None = None
    BAIDU_API_KEY: str | None = None  # 格式: api_key:secret_key
    MINIMAX_API_KEY: str | None = None
    DOUBAO_API_KEY: str | None = None
    OLLAMA_BASE_URL: str | None = "http://localhost:11434/v1"

    # 允许访问的内部 Git 主机名、通配符或 CIDR，以逗号分隔
    GIT_ALLOWED_HOSTS: str = ""
    SSH_ALLOWED_HOSTS: str = ""

    # GitHub配置
    GITHUB_TOKEN: str | None = None

    # GitLab配置
    GITLAB_TOKEN: str | None = None
    GITLAB_ORIGIN: str = "https://gitlab.com"

    # Gitea配置
    GITEA_TOKEN: str | None = None
    GITEA_ORIGIN: str | None = None

    # Bitbucket配置
    BITBUCKET_TOKEN: str | None = None
    BITBUCKET_ORIGIN: str = "https://bitbucket.org"

    # Gitblit配置
    GITBLIT_TOKEN: str | None = None
    GITBLIT_ORIGIN: str = ""

    # 扫描配置
    MAX_ANALYZE_FILES: int = 0  # 最大分析文件数，0表示无限制
    MAX_FILE_SIZE_BYTES: int = 200 * 1024  # 最大文件大小 200KB
    SCAN_EXTRA_EXTENSIONS: str = ""
    LLM_CONCURRENCY: int = 3  # LLM并发数
    LLM_GAP_MS: int = 2000  # LLM请求间隔（毫秒）

    # ZIP文件存储配置
    ZIP_MAX_EXTRACTED_BYTES: int = Field(default=2 * 1024 * 1024 * 1024, gt=0)
    ZIP_MAX_FILE_BYTES: int = Field(default=100 * 1024 * 1024, gt=0)
    ZIP_MAX_ENTRIES: int = Field(default=50000, gt=0)
    ZIP_MAX_COMPRESSION_RATIO: int = Field(default=200, gt=0)
    ZIP_STORAGE_PATH: str = "./uploads/zip_files"  # ZIP文件存储目录

    # 输出语言配置 - 支持 zh-CN（中文）和 en-US（英文）
    OUTPUT_LANGUAGE: str = "zh-CN"

    # ============ Agent 模块配置 ============

    EMBEDDING_BASE_URL: str | None = None  # 加入模型服务地址白名单的嵌入服务 Base URL

    # SSH配置
    SSH_CONFIG_PATH: str = "./data/ssh"  # SSH配置目录（存储known_hosts等）
    SSH_CLONE_TIMEOUT: int = 300  # SSH克隆超时时间（秒）
    SSH_TEST_TIMEOUT: int = 15  # SSH测试连接超时时间（秒）
    SSH_CONNECT_TIMEOUT: int = 10  # SSH连接超时时间（秒）

    # Agent 配置
    AGENT_TIMEOUT_SECONDS: int = 1800  # Agent 超时时间（30分钟）
    USD_TO_CNY_RATE: float = Field(default=7.2, gt=0)  # 美元成本折算人民币汇率

    # 沙箱配置（必须）
    SANDBOX_IMAGE: str = "deepaudit/sandbox-base:latest"  # 沙箱 Docker 镜像
    # 标准档基线 SAST 引擎：默认 opengrep（跨文件 taint）；如需回退设置 SAST_ENGINE=semgrep
    SAST_ENGINE: Literal["semgrep", "opengrep"] = "opengrep"
    # 仅 Opengrep 生效：默认启用 interfile: true 规则的跨文件污点分析；设为 false 可关闭
    SAST_INTERFILE: bool = True
    # 跨任务结果缓存（项目 + 源码指纹 + 规则/镜像/选项 作用域）
    AUDIT_CACHE_ENABLED: bool = True
    AUDIT_CACHE_PATH: str = ""  # 空值使用系统临时目录下的 deepaudit-audit-cache
    AUDIT_CACHE_TTL_HOURS: int = Field(default=168, ge=0, le=24 * 365)
    # 沙箱资源限额（内存 / CPU / 进程数）由管理员在 Web「系统配置 → 沙箱资源」中调整，
    # 见 app/services/system_settings.py；未保存时使用内置默认值（1GB / 2 CPU / 256）。
    # 沙箱的安全姿态固定在代码里，没有环境变量开关：断网、以非 root 用户运行、丢弃全部
    # Linux 能力、禁止提权（audit_engine/sandbox/manager.py）。超时由各调用点自己约束：
    # Verifier 的 sandbox_exec / sandbox_http 按参数限时，扫描器见 sast/runner.py。

    class Config:
        case_sensitive = True
        hide_input_in_errors = True
        env_file = ".env"
        extra = "ignore"  # 忽略额外的环境变量（如 VITE_* 前端变量）


settings = Settings()


def is_queue_execution_mode() -> bool:
    """Read the runtime execution mode through the config module for easy test patching."""
    return settings.TASK_EXECUTION_MODE == "queue"


def cors_allowed_origins() -> list[str]:
    return [value.strip() for value in settings.CORS_ALLOWED_ORIGINS.split(",") if value.strip()]
