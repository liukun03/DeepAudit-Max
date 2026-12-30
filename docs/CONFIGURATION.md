# DeepAudit-Max v5.0.0 配置说明

源码部署将后端配置放在 `backend/.env`。新实例可从 `backend/env.example` 复制模板。生产 Compose 通过其 `backend.environment` 中声明的变量向容器传值。任务的审计范围、并发和预算则在创建任务时设置。

## 服务启动

| 配置 | 用途 |
| :--- | :--- |
| `SECRET_KEY` | 必填。用 `openssl rand -hex 32` 生成并持久保存。所有后端副本和迁移进程使用同一密钥签发 JWT、加密凭据。 |
| `BOOTSTRAP_ADMIN_EMAIL`、`BOOTSTRAP_ADMIN_PASSWORD` | 可选，用于覆盖内置默认管理员。两者均未配置且系统没有可用管理员时，自动创建用户名 `admin`、初始密码 `Admin@12345678` 的系统管理员（不填写邮箱）。配置时须同时填写未注册邮箱和专用强密码，密码至少 12 个字符、最多 72 个 UTF-8 字节。 |
| `PUBLIC_REGISTRATION_ENABLED` | 设为 `false` 关闭公开注册，管理员仍可管理账户。 |
| `DATABASE_URL` | 完整的异步 PostgreSQL 连接串，优先于 `POSTGRES_SERVER`、`POSTGRES_USER`、`POSTGRES_PASSWORD` 和 `POSTGRES_DB`。本地从源码运行时数据库主机通常为 `localhost`，Compose 内为 `db`。 |
| `REDIS_URL`、`REDIS_PASSWORD` | 本地通常为 `redis://localhost:6379/0`，Compose 内为 `redis://redis:6379/0`。启用认证时后端、Worker 和 Redis 使用相同密码。`queue` 模式下用于实时事件与取消广播；任务队列和租约在 PostgreSQL。 |
| `TASK_EXECUTION_MODE` | `embedded`（默认，开发/测试，API 进程内执行任务）或 `queue`（Compose 生产，API 只入队，Worker 消费）。两种模式共用同一套任务创建接口。 |
| `WORKER_CONCURRENCY` | 每个 Worker 进程同时领取并执行的任务总槽位数，默认 2。 |
| `WORKER_INTERACTIVE_CONCURRENCY` | 从中预留的交互式槽位数，仅消费即时分析任务，默认 1；总并发为 1 时不会独占，避免 Agent 审计饿死。即时分析、快速扫描和 Agent 审计分别按 20/10/0 优先级排队。 |
| `WORKER_MAX_ATTEMPTS` | 租约过期任务的最大尝试次数，默认 2。达到上限后任务标记失败（Agent 任务仍需人工断点续跑）。 |
| `WORKER_RETRY_BACKOFF_SECONDS` | 租约过期后重新入队的退避秒数，默认 5。 |
| `WORKER_AUTO_RETRY_AGENT` | 租约过期后是否自动以断点续跑语义重新入队 Agent 审计，默认 `true`；设为 `false` 则标记失败等待人工续跑。即时分析自动重试，文件扫描不自动重试以避免重复问题记录。 |
| `WORKER_LEASE_SECONDS` | Worker 任务租约时长，默认 120 秒；Worker 会周期性续租，崩溃后过期任务由 `recover_expired_jobs` 标记失败/可续跑。 |
| `WORKER_POLL_INTERVAL_SECONDS` | 无任务时的队列轮询间隔，默认 1 秒。 |
| `WORKER_SHUTDOWN_TIMEOUT_SECONDS` | Worker 收到 SIGTERM 后等待当前任务收尾的时长，默认 45 秒；超过后取消任务并依赖检查点恢复。 |
| `CORS_ALLOWED_ORIGINS` | 逗号分隔的跨域来源白名单，默认空。Vite 开发代理和 nginx `/api/` 反向代理均为同源访问，无需配置；前后端分域名部署时才显式设置。Bearer token 认证不需要 credentialed CORS。 |
| `DB_POOL_SIZE`、`DB_MAX_OVERFLOW`、`DB_POOL_RECYCLE_SECONDS` | 每个 API/Worker 容器的 SQLAlchemy 连接池参数（默认 5/10/1800）。多副本部署时按容器数 × 池大小预留 PostgreSQL `max_connections`。 |
| `SANDBOX_ORPHAN_CLEANUP_INTERVAL_SECONDS`、`SANDBOX_ORPHAN_MAX_AGE_SECONDS` | Worker 周期性清理超过最大存活时间的托管沙箱容器，默认 3600 秒检查一次、最大存活 86400 秒；数据库中的运行中任务不会被清理。设为 0 可关闭周期清理。 |
| `TASK_EVENT_RETENTION_DAYS`、`TASK_CHECKPOINT_RETENTION_DAYS` | 已终态任务的历史事件/检查点保留天数，默认 0 关闭自动清理；启用后 Worker 按周期清理超过保留期的终态任务记录，运行中任务始终保留。 |
| `TASK_RETENTION_INTERVAL_SECONDS` | 保留策略清理周期，默认 3600 秒；设为 0 关闭。 |

升级时应核对正在运行的密钥和管理员状态。[签名密钥与管理员初始化](DEPLOYMENT_ADVANCED.md#配置签名密钥)

沙箱容器的内存、CPU 和进程数限额不通过环境变量配置。管理员在 Web 后台「系统配置 → 运行与资源 → 沙箱资源限额」中保存，任务创建沙箱时读取，因此保存后对新启动的审计任务生效，运行中的任务保持原限额。未保存时为 1GB、2 CPU、256 个进程；取值范围为内存 256–65536 MB、CPU 0.5–16、进程数 32–4096。基线扫描建议不低于默认值，启用 Joern 或 CodeQL 深度分析时建议 4GB 以上。

沙箱的安全设置固定在代码中，没有对应的开关：容器断网、以非 root 用户运行、丢弃全部 Linux 能力、禁止提权。沙箱内命令的超时由调用方决定：Verifier 的 `sandbox_exec` 默认 30 秒、最长 120 秒，`sandbox_http` 默认 10 秒、最长 60 秒；基线扫描器从 120 秒起、最长 300 秒。`env.example` 与 compose 文件中曾出现的 `SANDBOX_ENABLED`、`SANDBOX_NETWORK_DISABLED`、`SANDBOX_TIMEOUT`、`SANDBOX_NETWORK_MODE`、`SANDBOX_CAP_DROP`、`SANDBOX_NO_NEW_PRIVILEGES`、`SANDBOX_MEMORY_LIMIT`、`SANDBOX_CPU_LIMIT` 从未被读取，已删除；已有 `.env` 中残留这些变量不会产生影响。

## 项目导入与扫描配额

| 配置 | 用途 |
| :--- | :--- |
| `MAX_ANALYZE_FILES` | 逐文件扫描模式最多分析的文件数，`0` 表示不限制。 |
| `MAX_FILE_SIZE_BYTES` | 逐文件扫描模式单个源码文件的上限，默认 200KB；超过上限的文件会被跳过。该配置不限制 ZIP 解压，也不限制 Agent 深度审计。 |
| `ZIP_MAX_FILE_BYTES` | ZIP 单个条目解压上限，默认 100MB。超过上限的二进制/构建产物会被跳过；超过上限的源码文件会返回包含文件名、大小和环境变量名的错误。 |
| `ZIP_MAX_EXTRACTED_BYTES` | ZIP 总解压体积上限，默认 2GB。 |
| `ZIP_MAX_ENTRIES` | ZIP 可解压条目上限，默认 50000。为避免依赖目录导致误伤，原始目录条目允许达到该值的 4 倍，但在提取前会跳过非审计目录。 |
| `ZIP_MAX_COMPRESSION_RATIO` | ZIP 炸弹压缩比上限，默认 200，仅对大于 1MB 的文件启用，避免小文本文件误报。 |
| `ZIP_STORAGE_PATH` | ZIP 文件存储目录，默认 `./uploads/zip_files`。 |

解压前会校验所有条目的路径、重复路径、加密标记和文件类型，并跳过 `.git`、`node_modules`、`__MACOSX`、`__pycache__`、`.venv`、`venv` 等非审计目录，以及超过单文件配额的 `.jar`、图片、媒体和原生库等二进制产物。安全检查发生在跳过逻辑之前，因此跳过项中的路径穿越或恶意文件类型不会被放行。

## 模型与端点

| 配置 | 运行时含义 |
| :--- | :--- |
| `LLM_PROVIDER`、`LLM_MODEL` | 选择提供商和模型 ID。模型留空时使用适配器的默认值，固定模型 ID 可重复同一路由的评测。 |
| `LLM_API_KEY`、`OPENROUTER_API_KEY` | 通用密钥优先于平台专用密钥。使用 OpenRouter 专用密钥时清空模板中的通用示例值，并选择 `openrouter`。 |
| `LLM_BASE_URL` | 部署者指定的模型服务完整基础地址，含所需路径。OpenRouter 默认使用 `https://openrouter.ai/api/v1`。 |
| `MODEL_ALLOWED_ENDPOINTS` | 部署级模型服务白名单，额外允许用户在运行时选择模型服务地址，以逗号分隔。仅填写根地址（协议、主机和端口）时会放行该来源下全部路径；包含路径时按完整地址精确匹配。末尾斜杠会被忽略。管理员也可在 Web 后台“系统配置 → 访问控制 → 模型地址白名单”中维护额外地址，保存后立即对当前后端生效，无需重启；Web 名单与这里的部署级名单同时生效。 |
| `LLM_MAX_TOKENS` | 单次请求的配置输出长度，后端默认值为 4096。未显式指定本次请求的长度时，适配器还会按推理模式和提供商设置下限。 |
| `LLM_REASONING_EFFORT` | 支持该参数的模型可使用推理强度，例如 `high`。OpenRouter 的适配器将其写入原生 `reasoning.effort`。 |
| `LLM_TIMEOUT` | 环境变量以秒计，默认 150。该值作用于模型请求，任务总时限单独配置。 |

浏览器「系统配置」中保存的模型设置按字段优先于后端默认值。对于密钥，实际查找顺序是用户通用密钥、环境通用密钥、用户平台密钥、环境平台密钥。更换提供商时应同时核对模型 ID、密钥和端点。[配置解析](../backend/app/services/llm/service.py)、[各平台与输出上限](LLM_PROVIDERS.md)

以下片段适用于源码部署的 `backend/.env`。在本地配置中填写实际凭据。

```dotenv
LLM_PROVIDER=openrouter
LLM_MODEL=deepseek/deepseek-v4.1-flash-1017
LLM_API_KEY=
OPENROUTER_API_KEY=
LLM_REASONING_EFFORT=high
LLM_MAX_TOKENS=4096
```

预构建生产清单直接传入 `LLM_PROVIDER`、`LLM_MODEL`、`LLM_API_KEY` 和 `LLM_BASE_URL`。其他后端参数如 `LLM_REASONING_EFFORT` 需在实际部署清单的 `backend.environment` 中显式传递。前端的 `VITE_API_BASE_URL` 默认指向 `/api/v1`，模型密钥存放在后端。

## 每个 Agent 任务的参数

| 参数 | 默认值 / 范围 | 作用 |
| :--- | :--- | :--- |
| `engine_mode` | `standard`、`deep_joern`、`deep_codeql` | 标准引擎使用 Layer A，两个深度模式可增加 Layer B。 |
| `audit_profile` | `standard`、`deep`，默认 `deep` | 默认全仓深扫，聚合切片时按风险安排优先级。 |
| `target_files`、`exclude_patterns` | 可选列表 | 以相对仓库根目录的文件路径选定范围，以 glob 模式排除文件。目标为空表示全仓。 |
| `max_concurrency` | 默认 6，范围 1–16 | 同时工作的最大 Agent 数。降低并发可缓解模型服务限流。 |
| `token_budget` | 0 或省略表示不限 | 整个任务累计 Token 预算。正整数设置上限。 |
| `timeout_seconds` | 0 或省略表示不限，正值最大 86400 | 单次任务执行的总时限（秒）。模型调用和沙箱命令仍受各自超时约束。 |

调用 API 续跑可指定新的 `token_budget`、追加 `additional_token_budget` 或调整 `timeout_seconds`。工作台展示累计活跃时间、已用 Token 和供应商提供的费用数据。[Agent 审计指南](AGENT_AUDIT.md)

## 快速扫描的规则集与提示词

在「审计规则」（`/audit-rules`）管理团队规则集，在「提示词模板」（`/prompts`）维护中英文提示词。创建快速扫描任务时可选择要应用的规则集与模板。Agent 深扫的角色提示在引擎中定义，Hunter 使用的自定义扫描规则随审计记录在共享黑板上。[任务配置界面](../frontend/src/components/audit/CreateTaskDialog.tsx)、[Agent 角色提示](../backend/app/services/audit_engine/agents/prompts.py)

快速扫描任务在创建时使用 `analysis_mode=file_scan`，可选 `rule_set_id`、`prompt_template_id`；它逐文件调用一次 LLM，不复用 Agent 多阶段编排。
