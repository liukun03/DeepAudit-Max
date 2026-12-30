# DeepAudit-Max

**简体中文** | [English](README_EN.md) | [日本語](README_JA.md)

[![Version](https://img.shields.io/badge/version-5.0.0-blue.svg)](https://github.com/liukun03/DeepAudit-Max/releases)
[![License](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)
[![Python](https://img.shields.io/badge/Python-3.11%2B-3776ab.svg)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.100%2B-009688.svg)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React-18-61dafb.svg)](https://reactjs.org/)

**DeepAudit-Max** 是基于 [lintsinghua/DeepAudit](https://github.com/lintsinghua/DeepAudit) 的 **Max 增强版二次开发项目**，维护仓库为 [liukun03/DeepAudit-Max](https://github.com/liukun03/DeepAudit-Max)，当前版本 **5.0.0**。

原项目已经提供了确定性代码索引、六阶段 Multi-Agent 审计、HardGate、Joern/CodeQL、Docker 沙箱和基础报告能力。DeepAudit-Max 不重复建设这些基础能力，重点补齐它在**生产部署、多用户、任务可靠性、模型治理、审计可观测性和运维排障**上的差距。

原计划是基于原项目进行二开，持续迭代供公司内部使用，后计划还是采购商业产品（公司给预算了……），所以把项目开源出来。短时间内，迭代了较多功能，所以架构设计上可能存在不合理的地方，来不及解决。项目整体来讲确实还存在很多优化、提升的地方……

> 本文档只介绍 DeepAudit-Max 相对原项目新增了什么、改变了什么、修复了什么。完整代码和逐次提交可在 [commits/master](https://github.com/liukun03/DeepAudit-Max/commits/master/) 查看。
>
> 为保持升级兼容，`deepaudit` 包名、数据库名、Docker 镜像仓库名、环境变量前缀和 API 路径继续沿用原项目；DeepAudit-Max 是本仓库的对外项目名称。

---

## 与原项目的核心差异

| 维度 | 原项目 | DeepAudit-Max 的改动 |
| --- | --- | --- |
| 任务执行 | 任务主要由 API 进程内执行，缺少独立消费、租约和失败恢复模型 | PostgreSQL `task_jobs` 持久化队列 + 独立 `worker.py`；支持优先级、租约续期、重试退避、正常关闭、孤儿清理和跨进程取消 |
| 任务模型 | 新旧任务栈并存，审计任务、文件任务和即时分析分散 | 统一到 `AgentTask` + `task_jobs`；支持 `agent_audit`、`file_scan`、`instant_analysis` 三类作业，并移除旧任务栈（迁移 026） |
| 即时分析 | 单次请求式分析，缺少完整任务生命周期 | 入队运行、持久化历史、排队/执行/完成/失败/取消状态、分页、任务取消、终态保护和 PDF 报告 |
| 文件快速扫描 | 主要依赖 Agent 全流程或旧扫描入口 | 新增 `analysis_mode=file_scan`，逐文件做有界 LLM 分析，共用 Finding、事件流、报告和重新扫描流程 |
| 模型配置 | 用户级单套模型配置，管理能力有限 | 多 `LLMConfigProfile`（私有/公开）、管理员管控公开配置、默认配置、模型发现、端点白名单、推理强度和历史回放策略、按角色覆盖模型 |
| 多用户与权限 | 邮箱注册为主，审批、工号式用户名、任务归属和权限边界较弱 | 用户名或邮箱登录、可选邮箱、工号式用户名、公开展示注册开关、注册审批、强制改密、默认管理员与重置命令、任务归属/可见性校验 |
| 运行观测 | 缺少完整的运行时监控和统一日志中心 | 管理员 Runtime Monitor：队列、Worker 租约、容器、服务、数据库健康、性能趋势和容器控制；Log Center：审计/模型/沙箱/系统日志、筛选、导出和保留期 |
| 报告导出 | 基础报告导出，前后端职责和格式处理不统一 | 服务端统一生成 Markdown / JSON / HTML / PDF、统一导出选项、异步报告任务、Finding 翻译缓存、文件名规范化，以及 WeasyPrint 不可用时回退到无头浏览器 |
| 审计引擎 | 已有六阶段引擎和基础 HardGate | 源码片段先锚定再做 HardGate；Architect 大切片拆分；批量 SAST 分诊；跨任务基线缓存；Token/缓存优化；Java 规则包；Joern/CodeQL 稳定性修复；VulnGym 评测入口 |
| 界面 | 传统页面结构和较弱的任务对比视图 | 重做仪表盘、项目、统一任务列表、任务详情工作台、审计规则/提示词合并页、系统/个人设置、运行监控和日志中心 |
| 生产部署 | 以单后端镜像和 GHCR 为主 | 阿里云 ACR `linux/amd64` 5.0.0 镜像；生产 Compose 拆分为 `db-migrate`、`backend`、`worker`、`frontend`；增加健康检查和队列模式配置 |

---

## 新增能力

### 1. PostgreSQL 任务队列与独立 Worker

实现入口：`backend/app/worker.py`、`backend/app/services/task_queue.py`、`backend/app/services/task_execution.py`、`backend/app/services/task_lifecycle.py`、`backend/app/models/task_job.py`。

- 使用 PostgreSQL 作为队列、租约、尝试次数和重试状态的最终事实来源；
- 使用 `SKIP LOCKED` 领取作业，支持任务优先级、可用时间和过期租约恢复；
- `embedded` 用于开发/测试，`queue` 用于生产；生产 Compose 由独立 `worker` 服务消费任务；
- 为即时分析预留交互式槽位，避免长时间 Agent 审计长期占满并发；
- 支持按用户/模型 Profile 的资源槽位、Worker 心跳文件、最大尝试次数和重试退避；
- 支持任务取消跨进程广播，Redis Pub/Sub 用于实时事件和控制信号，PostgreSQL 事件表负责可回放历史；
- 任务终态、事件、检查点和沙箱容器支持保留期清理，Worker 崩溃后按策略恢复或保留断点续跑能力。

### 2. 统一任务模型与文件级快速扫描

实现入口：`backend/app/models/agent_task.py`、`backend/app/services/audit_engine/fast_scan.py`、`backend/app/services/task_lifecycle.py`。

- 将 Agent 审计、文件级扫描和即时分析统一到同一套任务生命周期和状态展示；
- 新增 `analysis_mode=file_scan`，逐文件执行有界 LLM 分析，不启动完整 Multi-Agent 编排；
- 快速扫描支持规则集、提示词模板、目标文件、排除模式、失败恢复和重新扫描；
- 每个文件对应审计切片，结果写入统一 `AgentFinding`、事件流、统计和报告；
- 移除旧版 `audit_tasks` / `audit_issues` 任务栈，前后端统一使用 `AgentTask` API；
- 任务列表可同时比较 Agent 审计和文件扫描的模式、状态、质量分、严重级别和创建时间。

### 3. 即时分析队列、历史与导出

实现入口：`backend/app/services/instant_analysis.py`、`backend/app/api/v1/endpoints/scan.py`、`frontend/src/pages/InstantAnalysis.tsx`。

- 即时分析从单次请求改为入队执行，状态持久化到数据库；
- 支持 `queued → analyzing → completed / failed / cancelled` 全生命周期；
- 提供全局/我的历史记录、分页、搜索、取消、终态删除和批量清理；
- 运行中和排队中的记录禁止删除，删除前有确认弹窗；
- 提交时冻结模型 Profile，避免执行过程中配置被修改；
- 同一用户和模型 Profile 共享并发桶，防止即时分析无限并发；
- 提供服务器端 PDF 报告导出。

### 4. 多模型配置 Profile 与模型治理

实现入口：`backend/app/models/llm_config.py`、`backend/app/services/llm/config_profiles.py`、`backend/app/services/llm/model_discovery.py`、`backend/app/services/llm/reasoning_policy.py`。

- 支持保存多个 LLM 配置 Profile，区分私有配置和管理员创建的公开配置；
- 普通用户只能管理自己的配置，公开配置只能由管理员发布或修改；
- 支持默认 Profile、模型发现、模型选择、连接测试和按 Agent 角色覆盖模型；
- 支持可编辑的模型端点允许列表，返回结构化的端点错误诊断；
- OpenAI 兼容地址自动补齐或规范 `/v1`，Ollama 使用 OpenAI 兼容接口；
- 支持 `auto / keep / drop / recent` 推理历史回放策略，降低无关 `reasoning_content` 带来的 Token 消耗和缓存失效；
- 根据美元用量估算并展示人民币成本，兼容不同模型返回的费用字段。

### 5. 账号、注册审批与多用户权限

实现入口：`backend/app/api/v1/endpoints/auth.py`、`backend/app/api/v1/endpoints/users.py`、`backend/app/services/system_settings.py`。

- 用户名（工号）或邮箱均可登录，邮箱不再强制必填；
- 管理员可开关公开注册，并设置新用户是否需要审批；
- 管理员审批、停用/启用用户，保护最后一个管理员；
- 首次启动支持默认管理员引导，提供 `reset-admin-password` 命令行重置工具；
- 支持强制改密、Token 版本失效旧会话、登录限流与安全登录审计；
- 修复任务可见性、项目创建者搜索、成员搜索、公开模型配置权限等访问控制问题；
- 管理员可查看用户列表、角色、审批状态和最近活动，用户可管理个人 Git 凭据和 SSH 密钥。

### 6. Runtime Monitor、Log Center 与系统设置

实现入口：`backend/app/services/runtime_monitor.py`、`backend/app/services/log_center.py`、`backend/app/services/log_retention.py`、`backend/app/services/system_settings.py`、`backend/app/api/v1/endpoints/runtime.py`、`backend/app/api/v1/endpoints/logs.py`。

- **Runtime Monitor**：引擎版本、支持模式、Docker 服务/沙箱状态、队列深度、Worker 租约、活跃任务、数据库健康、资源指标和性能趋势；管理员可启动、停止、重启受管容器；
- **Log Center**：统一记录操作、认证、任务、模型调用、沙箱、系统和安全事件，支持按类别/级别/用户/模块/时间/关键字筛选、分页和 CSV/JSON 导出；
- **日志安全与保留**：对 API Key、Token、密码等字段脱敏，支持日志保留策略、任务日志清理和写入熔断；
- **系统设置**：数据库持久化的管理员配置，包含模型与翻译、分析与引擎、运行与资源、访问控制、队列并发、沙箱资源限制、日志保留和注册策略；
- **个人设置与系统设置分离**：个人模型、分析参数、Git 平台、SSH 和数据处理与管理员配置分离。

### 7. 服务端报告、异步导出与 Finding 翻译

实现入口：`backend/app/services/report_jobs.py`、`backend/app/services/report_generator.py`、`backend/app/services/audit_engine/reports.py`、`backend/app/services/audit_engine/report_html.py`、`backend/app/services/finding_translation.py`、`frontend/src/pages/AgentAudit/components/ReportExportDialog.tsx`。

- 后端统一生成 Markdown、JSON、HTML 和 PDF 报告，前后端共用同一套报告字段和导出选项；
- 支持代码片段、修复建议、元数据、紧凑模式等导出开关；
- 异步报告任务 `AgentReportJob` 记录排队、翻译、生成和完成状态，可查询并下载；
- 在导出前批量翻译 Finding，并缓存翻译结果，避免重复调用模型；
- HTML 报告对 Finding 文本做转义，文件名统一规范化；
- 快速扫描报告独立适配文件级结果，支持重新扫描生命周期；
- WeasyPrint 缺少系统库时自动回退到无头 Chrome/Chromium 生成 PDF。

### 8. 审计引擎与评测增强

实现入口：`backend/app/services/audit_engine/`、`backend/eval/vulngym.py`、`backend/app/services/audit_engine/blackboard/hard_gate.py`。

- **HardGate 源码片段锚定**：在词法校验前先按“规范化逐行精确匹配 → 词法 token 子序列 → 当前切片内唯一跨文件匹配”定位证据；唯一匹配才自动修正行号，多候选保留 `ambiguous` 供人工判断；
- **切片与分诊**：Architect 提案拆分大切片，保留原入口和信号归属；支持批量设置 SAST 信号的误报/重复/跳过状态；
- **性能与缓存**：项目 + 源码指纹 + 规则/镜像/选项作用域内的跨任务基线缓存；规则包更新时自动使缓存失效；减少非必要推理历史回放；
- **标准引擎优化**：改进 Token 分配、预算保护、LSP/SAST 合并、文件过滤和检测策略；
- **Java 规则包**：增加 19 条覆盖 MyBatis、Fastjson、Spring、Shiro、Log4j、XStream、Velocity 等场景的 Semgrep 规则；
- **Joern / CodeQL 稳定性**：Joern 4.0.721、忽略结果标记间的非 JSON 诊断、允许 JNI 可执行 tmpfs；CodeQL 资源扩展与权限修复；OSV 公告消歧；
- **VulnGym 评测入口**：新增按 repo/commit 固定快照运行 `standard`、`deep_joern`、`deep_codeql` 的评测脚本和测试。

### 9. 沙箱工具链与部署增强

实现入口：`docker/sandbox/`、`docker-compose.prod.yml`、`docker-compose.prod.cn.yml`、`docs/DEPLOYMENT.md`。

- 在基础沙箱中补充 OpenGrep、更新 Gitleaks / OSV-Scanner、PHP/C/C++ 规则、常用 Python Web/安全依赖；
- 按语言与引擎模式路由 `base`、`jvm-go`、`native`、`deep` 镜像，Deep 镜像可单独选择安装 CodeQL；
- 支持 Joern 4.0.721、代理下载、多平台构建和离线镜像校验；
- 发布阿里云 ACR `linux/amd64` 镜像：backend、frontend、sandbox，以及 jvm-go、native、deep 扩展；
- 生产 Compose 增加迁移任务、Worker、健康检查、Docker 套接字挂载和受管容器标签。

### 10. Web 界面与工作台重构

- 统一可折叠侧栏、移动端抽屉、中英文切换和亮/暗/系统主题；
- 重做仪表盘、项目卡片、项目详情多标签页、统一任务列表和审计规则/提示词合并页；
- 重做任务详情工作台：实时/历史审计流、执行树、审计切片、Finding 证据链、攻击面/共享黑板、SAST 信号池和 Token/成本统计；
- 增加管理员运行监控、日志中心、系统设置和个人设置；
- 增加报告导出弹窗、二维码式状态统计、筛选和移动端响应式布局。

---

## 解决的问题

### 任务与队列

- 修复 Worker 实例 ID、任务运行记录 ID 的 32 位存储风险，统一改为 64 位；
- 修复删除任务后 `agent_task_runs`、上下文 artifact 等子记录残留；
- 修复运行中或排队中的即时分析记录被错误删除；
- 修复任务取消时数据库刷新未正确处理取消异常的问题；
- 修复任务可见性、项目创建者搜索、任务列表搜索和任务归属校验；
- 修复旧版任务 API 与新版 `AgentTask` 并存造成的页面和状态分叉。

### 认证、权限与项目

- 修复浏览器自动填充登录表单后提交不可靠的问题；
- 修复重置密码后旧会话仍可能可用的问题，增加 Token 版本失效；
- 限制公开模型配置只能由管理员创建或修改；
- 修复普通用户越权访问他人项目/任务、任务删除和即时分析历史的问题；
- 修复空邮箱、用户名登录、注册审批状态和默认管理员初始化边界问题；
- 修复 GitHub API 限流时项目导入失败，回退到 Git transport。

### 归档、上传与部署

- ZIP 解压时忽略符号链接、设备文件等特殊条目，避免目录穿越和危险文件落地；
- 为 ZIP 解压增加最大条目数、单文件大小、总解压大小和压缩比限制；
- 修复 ZIP 预览、上传路径、Shell 脚本 CRLF/LF 和静态资源权限问题；
- 修复生产部署迁移顺序、健康检查、Worker 启动和容器权限问题。

### 模型与 API

- 修复 OpenAI 兼容端点缺少 `/v1` 或重复 `/v1` 导致的调用失败；
- 修复 Ollama 在 OpenAI 兼容适配器中的调用问题；
- 修复模型端点错误信息不可诊断、公开模型配置权限不足的问题；
- 修复 API 错误、后端不可达和前端重复刷新提示的问题；
- 修复推理历史回放导致 Token 消耗和 Prompt 缓存命中率下降的问题。

### 审计引擎、沙箱与深度引擎

- 修复模型生成的源码片段行号漂移：提交前先做 HardGate 源码锚定；
- 修复 Architect 超大切片导致执行时间过长和入口点归属错误的问题；
- 修复 SAST 信号无法批量分诊、自定义规则默认配置和规则快照授权问题；
- 修复 Java 规则包更新后基线缓存不失效的问题；
- 修复 Joern 输出中非 JSON 诊断导致解析失败、JNI 需要可执行 tmpfs 的问题；
- 修复 CodeQL 分析资源不足和查询包权限问题；
- 修复 OSV 多公告 ID 关联错误和回归夹具不一致的问题。

### 报告与界面

- 修复 WeasyPrint 缺少系统库时 PDF 导出失败，增加无头浏览器回退；
- 修复报告格式、导出字段、报告语言、文件名和 Finding 翻译缓存不一致；
- 修复首屏任务详情、错误页、登录页自动填充、移动端显示和重复渲染问题；
- 修复亮/暗主题对比度、图表裁切、日志滚动和大文本渲染问题。

---

## 关键提交索引

| 改动 | 关键提交 |
| --- | --- |
| 队列模式 Worker、任务生命周期、文件扫描 | [`d073f08`](https://github.com/liukun03/DeepAudit-Max/commit/d073f08) |
| 即时分析队列与持久化 | [`bf56da2`](https://github.com/liukun03/DeepAudit-Max/commit/bf56da2) |
| 多 LLM 配置 Profile | [`d92c6d4`](https://github.com/liukun03/DeepAudit-Max/commit/d92c6d4) |
| 默认模型、模型发现与历史范围 | [`e1f4506`](https://github.com/liukun03/DeepAudit-Max/commit/e1f4506) |
| 注册审批与工号式用户名 | [`b8e74c0`](https://github.com/liukun03/DeepAudit-Max/commit/b8e74c0) |
| 统一日志中心与保留期 | [`4c1c6ce`](https://github.com/liukun03/DeepAudit-Max/commit/4c1c6ce) |
| Runtime Monitor 与容器控制 | [`8ef4dcd`](https://github.com/liukun03/DeepAudit-Max/commit/8ef4dcd) |
| 服务端报告重建与异步导出 | [`45f9455`](https://github.com/liukun03/DeepAudit-Max/commit/45f9455) [`3471b48`](https://github.com/liukun03/DeepAudit-Max/commit/3471b48) |
| 标准引擎 Token/效率优化与缓存 | [`1ee0e61`](https://github.com/liukun03/DeepAudit-Max/commit/1ee0e61) |
| Architect 切片拆分与分诊诊断 | [`7b7197b`](https://github.com/liukun03/DeepAudit-Max/commit/7b7197b) |
| HardGate 源码片段锚定 | [`8b02b1d`](https://github.com/liukun03/DeepAudit-Max/commit/8b02b1d) |
| Java 安全规则包 | [`6a10b22`](https://github.com/liukun03/DeepAudit-Max/commit/6a10b22) |
| VulnGym 评测入口 | [`cb8de22`](https://github.com/liukun03/DeepAudit-Max/commit/cb8de22) |
| ACR 镜像、品牌统一和浅色界面截图 | [`8bf5d20`](https://github.com/liukun03/DeepAudit-Max/commit/8bf5d20) [`fdb2cee`](https://github.com/liukun03/DeepAudit-Max/commit/fdb2cee) |

完整历史请查看 [commits/master](https://github.com/liukun03/DeepAudit-Max/commits/master/)。

---

## 界面差异（浅色模式）

> 以下截图来自本仓库当前运行界面，使用本地演示数据，均为浅色模式。

### 总览与项目

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/README-show/dashboard.png" alt="DeepAudit-Max 智能仪表盘" width="100%"><br>
<b>智能仪表盘</b><br>
项目、任务、风险、质量分、趋势、风险分布、项目概览和快捷操作一屏展示。
</td>
<td width="50%" valign="top">
<img src="docs/assets/README-show/agent-tasks.png" alt="DeepAudit-Max 统一任务列表" width="100%"><br>
<b>统一任务列表</b><br>
Agent 审计与文件扫描统一展示，支持状态筛选、质量分、严重级别和创建时间对比。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/projects.png" alt="DeepAudit-Max 项目管理" width="100%"><br>
<b>项目管理工作区</b><br>
项目汇总、来源筛选、搜索、卡片/列表视图和项目级指标。
</td>
<td valign="top">
<img src="docs/assets/README-show/project-detail.png" alt="DeepAudit-Max 项目详情" width="100%"><br>
<b>项目详情多标签页</b><br>
概览、审计任务、问题管理、报告管理，以及成员、活动和设置。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/agent-audit.png" alt="DeepAudit-Max Agent 审计入口" width="100%"><br>
<b>Agent 审计入口</b><br>
终端风格入口、系统状态、交互命令和历史任务入口。
</td>
<td valign="top">
<img src="docs/assets/README-show/instant-analysis.png" alt="DeepAudit-Max 即时分析" width="100%"><br>
<b>即时分析工作台</b><br>
代码/文件输入、模型配置、排队状态和持久化历史记录。
</td>
</tr>
</table>

### 任务详情工作台

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-trace.png" alt="DeepAudit-Max 实时审计流" width="100%"><br>
<b>实时执行流</b><br>
实时/历史回放、Agent 过滤、执行树和切片导航、Token 和耗时统计。
</td>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-findings.png" alt="DeepAudit-Max 漏洞与证据链" width="100%"><br>
<b>漏洞与证据链</b><br>
严重级别、CWE、文件行号、PoC 状态、翻译和人工分诊。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/audit-surface.png" alt="DeepAudit-Max 攻击面与共享黑板" width="100%"><br>
<b>攻击面与共享黑板</b><br>
入口点、防护措施、解析告警、仓库统计和函数摘要。
</td>
<td valign="top">
<img src="docs/assets/README-show/audit-sast.png" alt="DeepAudit-Max SAST 信号池" width="100%"><br>
<b>SAST 信号池</b><br>
按工具分组、处置状态筛选、严重级别和原始规则位置。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/audit-report.png" alt="DeepAudit-Max 报告导出" width="100%"><br>
<b>多格式报告导出</b><br>
Markdown、JSON、HTML、PDF、语言切换、预览和异步导出。
</td>
<td valign="top" align="center">
<img src="docs/assets/README-show/mobile-audit-trace.png" alt="DeepAudit-Max 移动端任务详情" width="44%"><br>
<b>移动端任务详情</b><br>
抽屉导航、顶部操作折行、主区域与执行树上下堆叠。
</td>
</tr>
</table>

### 后台管理与配置

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-config.png" alt="DeepAudit-Max 审计规则与提示词" width="100%"><br>
<b>审计规则与提示词</b><br>
规则集和提示词模板合并为一个页面，两个页签切换。
</td>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-prompts.png" alt="DeepAudit-Max 提示词模板" width="100%"><br>
<b>提示词模板管理</b><br>
启用开关、默认标记、查看、测试、复制和新建。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/runtime-monitor.png" alt="DeepAudit-Max 运行监控" width="100%"><br>
<b>Runtime Monitor</b><br>
队列、Worker、容器、服务、数据库健康和资源趋势。
</td>
<td valign="top">
<img src="docs/assets/README-show/log-center.png" alt="DeepAudit-Max 日志中心" width="100%"><br>
<b>统一日志中心</b><br>
认证、任务、模型、沙箱、系统和安全日志的筛选与导出。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/system-settings.png" alt="DeepAudit-Max 系统设置" width="100%"><br>
<b>系统设置</b><br>
模型与翻译、分析与引擎、运行与资源、访问控制。
</td>
<td valign="top">
<img src="docs/assets/README-show/personal-settings.png" alt="DeepAudit-Max 个人设置" width="100%"><br>
<b>个人设置</b><br>
个人模型、分析参数、Git 凭据、SSH 密钥和个人数据。
</td>
</tr>
</table>

---

## 快速开始

### 使用阿里云 ACR 镜像（linux/amd64）

仅部署预构建镜像时只需 Docker 与 Docker Compose。镜像仓库公开，无需登录 ACR：

```bash
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-backend:5.0.0
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-frontend:5.0.0
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:5.0.0

# 按需拉取语言/深度引擎扩展
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:jvm-go-5.0.0
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:native-5.0.0
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:deep-5.0.0
```

启动生产清单前先设置 `SECRET_KEY`、管理员初始化变量和 LLM 配置：

```bash
curl -fsSL https://raw.githubusercontent.com/liukun03/DeepAudit-Max/master/docker-compose.prod.yml -o docker-compose.prod.yml
docker compose -f docker-compose.prod.yml up -d
```

`docker-compose.prod.yml` 和 `docker-compose.prod.cn.yml` 均默认使用上述 ACR `5.0.0` 镜像。`deep-5.0.0` 仅包含 Joern，不包含 CodeQL；CodeQL 需按许可在本地使用 `--with-codeql` 构建。

### 源码开发与构建

```bash
git clone https://github.com/liukun03/DeepAudit-Max.git
cd DeepAudit-Max
cp backend/env.example backend/.env

# 启动基础设施
docker compose up -d db redis

# 构建基础沙箱
bash docker/sandbox/build.sh base

# 后端
cd backend
uv sync
uv run alembic upgrade head
uv run uvicorn app.main:app --reload

# 前端（另开终端）
cd frontend
pnpm install
pnpm dev
```

默认地址：前端 `http://localhost:3000`，后端 `http://localhost:8000`，API 文档 `http://localhost:8000/docs`。

首次启动若未设置 `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD`，且系统没有管理员，会创建用户名 `admin`、初始密码 `Admin@12345678` 的管理员；首次登录后请立即修改密码。生产环境建议关闭公开注册。

### 部署与迁移注意

- 完整部署、镜像、健康检查和反向代理配置见 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)；
- 从原项目升级前请备份 PostgreSQL 和上传目录；
- 迁移 `026_drop_legacy_audit_tables` 会删除旧版 `audit_tasks` / `audit_issues`，不再提供旧任务 API；
- 生产环境必须运行独立 `worker` 和 `db-migrate` 服务；
- 所有服务必须使用同一个 `SECRET_KEY`，否则旧 JWT 会话和加密凭据会失效。

---

## 代码结构与实现入口

<img src="docs/assets/README-show/architecture.svg" alt="DeepAudit-Max 核心审计引擎架构" width="100%">

*共享基础：原项目的确定性索引、六阶段审计、HardGate、SAST 与沙箱结构；DeepAudit-Max 在其外围补齐持久队列、独立 Worker、观测与治理。*

| 路径 | 职责 |
| --- | --- |
| `backend/app/worker.py` | 独立 Worker 入口、槽位、租约、心跳、清理循环 |
| `backend/app/services/task_queue.py` | PostgreSQL 任务队列、优先级、租约、资源槽位 |
| `backend/app/services/task_execution.py` | 作业分发、Agent 审计、文件扫描、即时分析执行 |
| `backend/app/services/task_lifecycle.py` | 统一任务创建、状态、重试、删除和续跑 |
| `backend/app/services/audit_engine/fast_scan.py` | 文件级快速扫描 |
| `backend/app/services/instant_analysis.py` | 即时分析队列与历史 |
| `backend/app/models/llm_config.py` | 多模型配置 Profile |
| `backend/app/services/runtime_monitor.py` | Runtime Monitor、队列和容器控制 |
| `backend/app/services/log_center.py` | 统一日志中心、事件采集和脱敏 |
| `backend/app/services/report_jobs.py` | 异步报告生成与翻译 |
| `backend/app/services/audit_engine/blackboard/hard_gate.py` | 源码片段锚定与 HardGate |
| `backend/eval/vulngym.py` | VulnGym 引擎评测 |
| `frontend/src/pages/AgentAudit/` | 任务详情工作台 |
| `frontend/src/pages/AgentTasks.tsx` | 统一任务列表 |
| `frontend/src/pages/RuntimeMonitor.tsx`、`frontend/src/pages/LogCenter.tsx` | 管理员观测页面 |
| `docs/ARCHITECTURE.md`、`docs/ANALYSIS_ENGINE_OVERVIEW.md` | 架构和引擎说明 |

---

## 测试与验证

```bash
# 后端
cd backend
uv run pytest tests/audit_engine/ tests/test_security_regressions.py -q

# 前端
cd frontend
pnpm test
pnpm type-check
pnpm build
```

仓库内还有针对任务队列、Worker、即时分析、报告、翻译、归档、LLM Profile、运行时监控、日志中心、源码锚定和 Java 规则包的后端测试，以及 OpenAPI 类型生成测试。

---

## 许可证与致谢

DeepAudit-Max 基于 [lintsinghua/DeepAudit](https://github.com/lintsinghua/DeepAudit) 二次开发。原项目的架构、基础能力和社区贡献归原作者及贡献者所有；本仓库新增能力、修复和文档遵循 [AGPL-3.0](LICENSE) 许可证。

请仅将本项目用于合法的安全研究、代码审计和已授权测试，并遵守原项目的许可证、免责声明和安全披露约定。
