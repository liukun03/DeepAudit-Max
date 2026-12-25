# DeepAudit v4.0.0 系统架构

一次 Agent 审计从项目所有者选择仓库或 ZIP 开始。FastAPI 创建任务，审计引擎建立源码索引并分配切片，PostgreSQL 保存证据、进度和事件。终端工作台可以在任务执行中订阅事件，也可以在任务结束后重新打开同一份记录。

## 组件与数据流

| 组件 | 职责 | 实现入口 |
| :--- | :--- | :--- |
| V3 终端工作台 | React 展示阶段、执行树、切片、SAST 信号、共享黑板和证据链，提供停止、续跑和报告导出 | [工作台](../frontend/src/pages/AgentAudit/)、[任务配置](../frontend/src/components/agent/CreateAgentTaskDialog.tsx) |
| FastAPI 与 SSE | 验证用户及项目归属，创建任务并入队；按 `after_sequence` 从数据库回放事件并订阅实时广播。事件带有单调递增的序号 | [任务端点](../backend/app/api/v1/endpoints/agent_tasks.py)、[实时广播](../backend/app/services/realtime.py) |
| Worker 与任务队列 | `docker compose` 生产环境中，独立 Worker 进程通过 PostgreSQL `task_jobs`（`SKIP LOCKED`/租约）领取任务，执行审计、文件扫描和即时分析，并独占沙箱容器的创建与清理。任务按类型优先级排队，并预留交互式槽位保证即时分析低延迟；崩溃租约过期后即时分析/Agent 任务按重试策略恢复 | [Worker](../backend/app/worker.py)、[任务队列](../backend/app/services/task_queue.py) |
| Audit Engine v2 | 在任务工作区内完成 Baseline、Architect、Parallel Hunt、Critic、Verifier 和 Report。不同角色使用不同的工具集合，读写同一份黑板 | [pipeline.py](../backend/app/services/audit_engine/pipeline.py)、[agents/](../backend/app/services/audit_engine/agents/) |
| LLM 服务 | 解析用户和部署配置，选择适配器。网关按任务预算记录输入、输出、缓存命中和可用的费用数据 | [模型服务](../backend/app/services/llm/)、[调用网关](../backend/app/services/audit_engine/runtime/gateway.py) |
| Docker 沙箱 | 离线运行 SAST、语言服务及相关回归测试。按项目语言和引擎模式选择任务镜像 | [沙箱管理](../backend/app/services/audit_engine/sandbox/)、[镜像构建](../docker/sandbox/) |

产品版本为 **v4.0.0**，新任务在数据库中标记为 `engine_version="v2"`，**V3** 是终端工作台的界面名称。

## 索引、持久化与恢复

- **源代码与索引。** 工作区来自导入的仓库或持久化上传的 ZIP。Layer A 在任务期间建立 SQLite FTS5、符号表和调用图。Layer B 可在沙箱内构建 Joern CPG 或 CodeQL 数据库。
- **任务与事实。** PostgreSQL 的 `agent_tasks` 保存配置、状态和汇总用量，`agent_task_runs` 按每次领取的 `run_id` 记录 Worker 实例、租约来源、源修订与显式 `outcome`；`audit_slices`、`audit_sast_signals`、`audit_blackboard_notes` 和 `agent_findings` 保存审查范围、扫描信号、共享笔记和候选发现。[数据模型](../backend/app/models/agent_task.py)
- **事件与检查点。** `agent_events` 为 SSE 重连提供历史，`agent_tree_nodes` 保存执行树，`agent_checkpoints` 保存恢复状态；运行事件通过批量 journal 合并提交，并在检查点/终态转换前刷新以保证顺序与 fencing。检查点中的大型上下文 artifact 会按内容哈希外置到 `agent_context_artifacts`，状态 JSON 仅保留引用，恢复时自动回填。持久化层将阶段快照、写操作的黑板差量和节点进度衔接起来。恢复时重建任务所需的临时索引，复用已提交的切片和裁决。[持久化实现](../backend/app/services/audit_engine/persistence.py)
- **报告导出。** `/api/v1/agent-tasks/{task_id}/report` 与 `/export` 支持 Markdown / JSON / HTML / PDF 与统一导出选项（代码片段、修复建议、元数据、紧凑模式）；HTML 报告由后端基于规范 JSON 报告生成并转义不可信内容，各格式共用同一套字段过滤与数据装配规则。前端报告导出对话框直接请求后端生成的各格式内容，不再在浏览器内二次渲染或过滤报告。  
- **文件级快速扫描。** 快速扫描创建 `AgentTask(analysis_mode=file_scan)`，由轻量 `FastScanRunner` 逐文件执行单次 LLM 分析，支持规则集（`rule_set_id`）与提示词模板（`prompt_template_id`），不做跨文件多 Agent 编排；每个文件对应一条 `AuditSlice`，结果写入统一 `AgentFinding`、事件流与报告体系。Agent 审计仍使用六阶段引擎；`audit_profile=quick` 是 Agent 内部的受限档位（切片上限 6、降低迭代预算并跳过 Verifier）。  
- **管理员观测。** `GET /api/v1/admin/runtime/queue` 返回队列深度、按任务类型状态、最老排队时长、租约持有者和运行中 job；`/api/v1/admin/runtime` 快照也包含队列数据，RuntimeMonitor 概览页显示任务队列卡片。Worker 容器带 `qzaudit.managed`/`qzaudit.service=worker` 标签，可在 RuntimeMonitor 的服务列表中查看容器状态。
- **持久化优化与保留。** 黑板增量写入的 checkpoint 会依据 `blackboard_delta` 只更新发生变化的 slice/signal/finding 行，未变化的行跳过重写；终态任务的事件/检查点可通过保留天数配置由 Worker 周期清理（默认关闭）。
- **部署服务。** Compose 生产清单启动 API、Worker、PostgreSQL、Redis 和一次性迁移作业。API 容器只创建任务、入队和提供 SSE/报告；Worker 容器消费 `task_jobs` 并管理沙箱与工作区。PostgreSQL 保存任务、队列租约、事件历史和恢复状态；Redis 只承担实时事件广播和取消信号（不是任务事实源）；Worker 周期性从数据库刷新模型地址白名单。本地开发默认 `TASK_EXECUTION_MODE=embedded`，仍可在 API 进程内执行任务。

## 模块化 Docker 沙箱

标准引擎按语言路由到 `base`、`jvm-go` 或 `native` 镜像。`deep_joern` 和 `deep_codeql` 使用 `deep` 镜像，后者还需在构建时选择 CodeQL bundle。缺少扩展镜像时路由器会提示回退。沙箱不可用时，任务记录警告并继续使用源码索引。评估覆盖率时应同时查看实际执行和跳过的工具。[部署与镜像映射](DEPLOYMENT.md#模块化沙箱镜像)

## 安全边界

- API 按项目归属授权访问任务、事件和报告。自定义模型地址由部署者指定完整基础 URL，云端模型会接收被选入上下文的源码。内网部署可使用 Ollama。[配置说明](CONFIGURATION.md)
- 任务容器禁用网络，以非 root 用户运行，移除 Linux capabilities 并限制内存、CPU 和进程数。源码供读取，临时产物写入 `/work`。Worker 负责创建/清理沙箱；API 容器保留 Docker 套接字仅用于管理员运行监控（RuntimeMonitor），后续可改为 Worker 代理接口。[沙箱实现](../backend/app/services/audit_engine/sandbox/manager.py)
- HardGate 将证据引用与工作区原文做词法匹配，再交给独立角色判断语义。HTML 导出转义不可信内容并过滤 URL 协议，PDF 通过自动转义模板与受限资源加载器生成。[HTML 导出](../frontend/src/pages/AgentAudit/components/ReportExportDialog.tsx)、[PDF 渲染](../backend/app/services/report_generator.py)

## 文档索引

| 读者要做的事 | 文档 |
| :--- | :--- |
| 创建、观察和恢复审计，下载报告 | [Agent 审计用户指南](AGENT_AUDIT.md) |
| 跟踪切片、证据校验、裁决和检查点的实现 | [Agent 引擎架构](AGENT_AUDIT_ARCHITECTURE.md) |
| 部署或升级实例，选择沙箱镜像 | [部署指南](DEPLOYMENT.md)、[部署验收清单](AGENT_DEPLOYMENT_CHECKLIST.md) |
| 设置模型、密钥与任务上限 | [配置说明](CONFIGURATION.md)、[LLM 平台](LLM_PROVIDERS.md) |
| 核对离线工具、语言扩展与深度引擎 | [安全工具配置](SECURITY_TOOLS_SETUP.md) |
| 排查任务状态、费用与基准评测问题 | [常见问题](FAQ.md) |
| 启动后端开发环境和运行测试 | [后端开发指南](../backend/README.md) |
| 查阅旧版论文设计 | [历史设计归档](PAPER_ARCHITECTURE.md) |
