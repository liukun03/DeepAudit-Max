# DeepAudit（二次开发增强版）

**简体中文** | [English](README_EN.md) | [日本語](README_JA.md)

[![Version](https://img.shields.io/badge/version-5.0.0-blue.svg)](https://github.com/liukun03/DeepAudit/releases)
[![License](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)
[![Python](https://img.shields.io/badge/Python-3.11%2B-3776ab.svg)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.100%2B-009688.svg)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React-18-61dafb.svg)](https://reactjs.org/)

本项目是基于 [lintsinghua/DeepAudit](https://github.com/lintsinghua/DeepAudit) 的二次开发版本，当前维护仓库为 [liukun03/DeepAudit](https://github.com/liukun03/DeepAudit)。它在原项目的确定性代码分析、六阶段 Multi-Agent 安全审计和沙箱验证能力之上，重点增强了任务调度、扫描模式、模型管理、多用户权限、运行监控、日志审计、报告导出和审计引擎可靠性，版本升级为 **5.0.0**。

> 原项目的架构设计、基础能力和社区贡献归原作者及贡献者所有。本仓库继续遵循 **AGPL-3.0** 许可证；本 README 仅介绍本仓库自身的新增功能、增强能力和修复内容。

---

## 目录

- [项目定位](#项目定位)
- [后台 Web 界面与任务详情优化](#后台-web-界面与任务详情优化)
- [相对原项目新增的功能](#相对原项目新增的功能)
- [增强的能力](#增强的能力)
- [修复的问题](#修复的问题)
- [系统架构](#系统架构)
- [快速开始](#快速开始)
- [配置重点](#配置重点)
- [测试与验证](#测试与验证)
- [升级注意事项](#升级注意事项)
- [文档入口](#文档入口)
- [许可证与致谢](#许可证与致谢)

---

## 项目定位

DeepAudit 是一个面向代码仓库和 ZIP 项目的 AI 安全审计平台：

- 使用 Tree-sitter、SQLite FTS5、调用图、按需 LSP 和离线 SAST 建立确定性代码索引；
- 使用六阶段 Multi-Agent 流程完成 `Baseline → Architect → Parallel Hunt → Critic → Verifier → Report`；
- 支持 `standard`、`deep_joern`、`deep_codeql` 三种审计引擎；
- 使用隔离的 Docker 沙箱执行 SAST 和验证脚本；
- 支持 Agent 深度审计、文件级快速扫描和即时代码分析；
- 通过服务器端渲染导出 Markdown、JSON、HTML 和 PDF 报告。

本仓库重点解决原项目在生产化使用中的几个问题：任务执行如何可靠排队和恢复、大量用户如何隔离模型和权限、审计过程如何监控和排障、报告和日志如何沉淀、深度引擎如何稳定运行，以及模型生成证据的行号漂移如何被自动修正。

---

## 后台 Web 界面与任务详情优化

> 以下截图均来自本仓库 **DEEPAUDIT v5.0.0** 的真实运行界面（**浅色模式**，使用本地演示数据），不是设计稿。界面支持中英文切换、亮色/暗色/跟随系统主题、桌面侧栏折叠和移动端抽屉导航。

### 系统总览、项目与任务入口

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/README-show/dashboard.png" alt="DEEPAUDIT 智能仪表盘" width="100%"><br>
<b>智能仪表盘</b><br>
项目数、审计任务、待处理风险、平均质量分四类核心指标，配合代码质量趋势、风险等级分布、项目风险概览、快捷操作和系统状态，一屏掌握审计态势。
</td>
<td width="50%" valign="top">
<img src="docs/assets/README-show/agent-tasks.png" alt="DEEPAUDIT 统一任务列表" width="100%"><br>
<b>统一任务列表</b><br>
集中展示 Agent 深度审计与文件级快速扫描任务，支持按任务/项目搜索和全部、运行中、已完成、失败状态筛选；列表同时展示创建人、任务模式、状态、质量分/进度、严重级别统计和创建时间。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/projects.png" alt="DEEPAUDIT 项目管理" width="100%"><br>
<b>项目管理工作区</b><br>
顶部汇总项目总数、仓库项目和 ZIP 项目；支持全部项目/我的项目、来源筛选、搜索以及卡片/列表视图切换。每个项目卡片直接展示所有者、语言/状态标签、任务数、问题数、平均质量分、创建时间、仓库来源和审计入口。
</td>
<td valign="top">
<img src="docs/assets/README-show/project-detail.png" alt="DEEPAUDIT 项目详情" width="100%"><br>
<b>项目详情多标签页</b><br>
顶部汇总审计任务、已完成任务、发现问题和平均质量分，主体拆分为项目概览、审计任务、问题管理、报告管理四个标签页，并整合最近活动、成员、项目设置、ZIP/Git 信息和快捷启动审计。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/agent-audit.png" alt="DEEPAUDIT Agent 审计入口" width="100%"><br>
<b>Agent 审计入口</b><br>
v5.0.0 终端风格首页，展示系统版本、6 阶段引擎状态和交互式命令入口，同时提供新建 Agent 审计和查看历史审计任务的明确入口。
</td>
<td valign="top">
<img src="docs/assets/README-show/instant-analysis.png" alt="DEEPAUDIT 即时分析" width="100%"><br>
<b>即时分析工作台</b><br>
左右分栏布局：左侧选择编程语言、提示词模板、模型配置并粘贴代码或上传文件；右侧查看全局/我的历史记录、排队状态、任务状态、分析结果、报告和受保护的终态删除操作。
</td>
</tr>
</table>

### 任务详情工作台

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-trace.png" alt="DEEPAUDIT 任务详情实时执行流" width="100%"><br>
<b>实时执行流与历史回放</b><br>
事件按思考、工具调用、Agent 输出、验证、信息等类型着色并显示时间戳；工具栏支持历史回放、记录总数、Agent 过滤、自动滚动和活动日志导出。右侧执行树与审计切片可切换浏览。
</td>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-findings.png" alt="DEEPAUDIT 漏洞与证据链" width="100%"><br>
<b>漏洞与证据链</b><br>
顶部统计已验证、静态确认、待复核和被 Critic 拦截的数量，支持按严重级别、漏洞类型、处置状态和关键字筛选；每条 Finding 展示 CWE、文件与行号、PoC 状态，并可展开证据链、修复建议、最小修复 diff、翻译和人工分诊。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/audit-surface.png" alt="DEEPAUDIT 攻击面与安全黑板" width="100%"><br>
<b>攻击面与共享黑板</b><br>
展示编程语言分布、入口点数量、防护措施数量、解析告警、仓库统计、全局防护措施和函数摘要，把 Architect 与多 Agent 共享黑板中的上下文直接呈现给审计人员。
</td>
<td valign="top">
<img src="docs/assets/README-show/audit-sast.png" alt="DEEPAUDIT 静态扫描告警池" width="100%"><br>
<b>SAST 信号池</b><br>
按 Semgrep/OpenGrep、OSV-Scanner、Bandit 等工具分组展示 16 条静态扫描告警，支持按工具和处置状态筛选；每条信号同时显示严重级别、具体规则、人工确认/重复/误报状态、文件路径与行号。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/audit-report.png" alt="DEEPAUDIT 审计报告导出" width="100%"><br>
<b>多格式报告导出</b><br>
导出面板聚合漏洞总数、高危数、已验证数与质量分，支持 Markdown、JSON、HTML、PDF 格式切换、中英文报告语言、导出选项、在线预览、搜索、复制和直接下载。
</td>
<td valign="top" align="center">
<img src="docs/assets/README-show/mobile-audit-trace.png" alt="DEEPAUDIT 移动端任务详情" width="44%"><br>
<b>移动端响应式布局</b><br>
窄屏下侧栏收起为抽屉，顶部状态与操作区自动换行，主工作区和右侧执行树下移堆叠，实时日志、筛选器和证据视图仍可在手机宽度下操作。
</td>
</tr>
</table>

### 后台配置、监控与运维界面

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-config.png" alt="DEEPAUDIT 审计规则与提示词" width="100%"><br>
<b>审计规则与提示词统一入口</b><br>
将审计规则集和提示词模板合并到同一个“审计规则与提示词”页面，通过页签切换；规则集支持默认标记、系统/自定义分类、语言和规则类型、启停状态、导入、新建和导出。
</td>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-prompts.png" alt="DEEPAUDIT 提示词模板管理" width="100%"><br>
<b>提示词模板管理</b><br>
模板卡片集中展示用途说明、系统/自定义标签、启用开关、提示词摘要和操作入口，可直接查看、测试、复制、设为默认、新建或关闭模板。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/runtime-monitor.png" alt="DEEPAUDIT 运行监控" width="100%"><br>
<b>运行监控</b><br>
管理员专属的运行监控页面，15 秒自动刷新；查看当前引擎版本与支持模式、Docker 容器和服务状态、队列等待数量、Worker 租约、运行中任务、数据库健康检查和资源趋势。
</td>
<td valign="top">
<img src="docs/assets/README-show/log-center.png" alt="DEEPAUDIT 日志中心" width="100%"><br>
<b>统一日志中心</b><br>
汇总操作、认证、任务、模型调用、沙箱、系统和安全日志；提供日志总数、近 24 小时数量、异常数、活跃用户数、类别与级别筛选、关键字/时间/模块过滤、分页和日志导出。
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/system-settings.png" alt="DEEPAUDIT 系统设置" width="100%"><br>
<b>管理员系统设置</b><br>
将模型与翻译、分析与引擎、运行与资源、访问控制集中到管理员后台；支持公开/私有模型配置、模型列表发现、连接测试、推理强度、自定义请求头和密钥遮蔽显示。
</td>
<td valign="top">
<img src="docs/assets/README-show/personal-settings.png" alt="DEEPAUDIT 个人设置" width="100%"><br>
<b>个人设置</b><br>
个人设置与系统设置明确分离，当前用户可独立管理模型配置、分析参数、GitHub/GitLab/Gitea/Bitbucket/Gitblit 凭据、SSH 密钥和个人数据，不影响其他用户。
</td>
</tr>
</table>

### 后台功能布局优化

- **统一可折叠侧栏导航**：将 Agent 审计、仪表盘、项目管理、任务列表、即时分析、审计规则与提示词、个人设置、系统设置、日志中心、运行监控、用户管理和回收站整合到同一侧栏；管理员专属入口只对管理员显示，当前页面有明确的选中态，桌面端可折叠为图标栏，移动端自动切换为抽屉导航。
- **侧栏底部常驻全局控制**：主题（亮色/暗色/跟随系统）、界面语言（中文/EN）、账号管理、当前版本和在线状态集中在侧栏底部，不再占用主内容区。
- **统一页面头部**：各页面采用一致的“图标 + 标题 + 副标题 + 右侧主操作”结构，新建项目、新建任务、启动审计、导出日志、刷新等操作位置固定。
- **仪表盘信息层级重构**：优先展示核心数量和平均质量分，再展示代码质量趋势与风险等级分布，将项目风险概览、快捷操作和系统状态放到次级区域，减少首屏噪声。
- **项目工作区增强**：项目列表增加统计汇总、搜索/来源筛选、卡片视图和列表视图切换；项目详情增加概览、任务、问题、报告四个标签页，并整合成员、最近活动、设置和数据源信息。
- **任务列表统一观察视角**：Agent 深度审计和文件级快速扫描不再分散在不同页面，统一展示任务模式、所属项目、创建人、状态与进度、质量分、严重级别统计和创建时间，便于横向比较与快速进入任务详情。
- **审计规则与提示词合并管理**：原先分散的审计规则和提示词模板合并为一个页面，使用两个页签切换；规则集和模板都提供启用/停用、导入/导出、创建和测试等操作，减少跳转和重复导航。
- **个人设置与系统设置分离**：个人模型、分析参数、Git 凭据和数据处理放在个人设置；管理员专用的模型公开配置、引擎策略、运行资源、访问控制、用户管理、运行监控和日志中心放在系统后台。
- **运行与审计可观测性**：新增 Runtime Monitor 和日志中心，覆盖队列、Worker、容器、数据库、资源趋势、沙箱日志、模型调用和审计操作，管理员无需进入容器即可排查任务失败或模型连接问题。

### 任务详情工作台优化

- **顶部任务操作栏**：集中展示任务名称、完成/运行/失败状态、审计模式、引擎类型和扫描范围，并提供返回、导出报告、新建审计；按任务状态显示断点续跑、重新扫描、停止任务等操作，错误信息在独立提示条中展示。
- **四个主工作区页签**：Agent 深度审计提供“实时执行流”“漏洞与证据链”“攻击面与安全黑板”“静态扫描告警”；文件级快速扫描会自动切换为文件进度和逐文件结果，并隐藏不适用的 Agent/SAST 面板。
- **实时日志与历史回放**：支持 SSE 实时连接、历史回放、Agent 过滤、自动滚动开关、日志过滤、源码与 JSON 语法高亮、工具输入输出展开、证据关联跳转和 JSON/Markdown 活动日志导出。
- **执行树与审计切片**：右侧栏可在 Agent 执行树和审计切片之间切换；执行树显示当前 Agent 层级、事件数和发现数，切片列表显示状态与覆盖情况，点击后可联动主工作区。
- **统计面板**：实时展示任务阶段、安全评分、切片覆盖率、SAST 告警处置率、Token 用量、活跃耗时、Prompt 缓存命中率、发现总数和严重级别分布；页面状态与后端事件流同步。
- **漏洞与证据链**：支持按严重级别、漏洞类型、处置状态和关键字筛选；Finding 卡片展示 CWE、文件路径、行号、PoC 是否复现、人工分诊状态，并可展开证据链、攻击前提、修复建议、最小修复 diff，支持 Finding 翻译和人工确认。
- **攻击面与共享黑板**：展示语言分布、入口点数、防护措施数、解析告警、仓库统计、全局防护措施和函数摘要，将架构阶段与多 Agent 共享黑板的中间结果可视化。
- **SAST 告警池**：按静态扫描工具分组展示原始告警，支持按工具、处置状态筛选，显示严重级别、规则 ID、规则描述、文件行号和人工确认/重复/误报状态，便于快速分诊。
- **桌面与移动端响应式**：桌面端主工作区与右侧审计栏并排固定视口，长日志和代码片段各自独立滚动；移动端顶部状态与操作区自动换行，执行树下移并与主工作区上下堆叠，避免横向溢出和页面抖动。

---

## 相对原项目新增的功能

### 1. PostgreSQL 持久化任务队列和独立 Worker

新增 `backend/app/worker.py`、`backend/app/services/task_queue.py` 和 `task_jobs` 数据模型，提供：

- PostgreSQL 作为任务队列和租约的最终事实来源；
- 独立 Worker 进程消费审计任务，API 与任务执行解耦；
- `TASK_EXECUTION_MODE=embedded`（开发/测试）和 `queue`（生产）两种执行模式；
- 任务优先级、租约续期和过期恢复；
- 交互式即时分析容量预留，避免被长时间 Agent 审计全部占满；
- 按模型 Profile 配置的并发槽位；
- Worker 最大尝试次数、重试退避和正常关闭超时；
- 已终态任务和日志的定期清理策略；
- 管理员队列概览和运行中任务统计。

相关环境变量包括：

```dotenv
TASK_EXECUTION_MODE=queue
WORKER_CONCURRENCY=2
WORKER_INTERACTIVE_CONCURRENCY=1
WORKER_LEASE_SECONDS=120
WORKER_MAX_ATTEMPTS=2
WORKER_RETRY_BACKOFF_SECONDS=5
```

### 2. 文件级快速扫描模式

新增 `analysis_mode=file_scan`（代码入口 `backend/app/services/audit_engine/fast_scan.py`）：

- 与 Agent 深度审计统一使用 `AgentTask` 模型；
- 逐文件执行有界 LLM 分析，不启动完整 Multi-Agent 编排；
- 支持绑定审计规则集和提示词模板；
- 发现结果统一写入 `AgentFinding`、事件流和报告；
- 支持失败恢复、重新扫描和状态查询；
- 在创建快速扫描任务时自动禁用不适用于该模式的深度引擎配置。

### 3. 即时分析持久化与排队

新增 `backend/app/services/instant_analysis.py`：

- 即时分析不再是一次性请求，而是进入队列执行；
- 任务状态和结果持久化，支持查询历史记录；
- 支持搜索、分页、取消、失败恢复；
- 仅允许删除已终态记录，运行中任务禁止删除；
- 提供服务器端生成的即时分析报告；
- 取消/失败状态、执行进度和结果可追踪。

### 4. 多 LLM 配置 Profile、模型发现和端点管理

新增 `backend/app/services/llm/config_profiles.py`、`model_discovery.py`、`reasoning_policy.py`：

- 支持多个 LLM 配置 Profile；
- 配置文件分为私有配置和公开配置；
- 每个用户可设置自己的默认 Profile；
- 管理员可以控制公开配置的创建和修改；
- 自动发现模型服务可用模型，并在界面中选择；
- 可编辑的模型服务地址允许列表；
- OpenAI 兼容服务地址自动规范化，兼容 `/v1` 结尾差异；
- 支持推理强度、历史推理内容回放策略；
- Ollama 使用 OpenAI 兼容接口接入；
- 配置文件来源、密钥和端点隔离，错误信息结构化返回。

### 5. 管理员 Runtime Monitor

新增 `backend/app/services/runtime_monitor.py`、`backend/app/api/v1/endpoints/runtime.py` 和前端 Runtime Monitor 页面：

- 查看任务队列深度、等待时间、Worker 租约；
- 查看活跃任务、任务阶段和 Worker 运行状态；
- 查看受管沙箱容器和服务容器的运行状态、资源使用和趋势；
- 查看 PostgreSQL 健康状态；
- 区分 `DEEPAUDIT` 管理的容器与其他容器；
- 管理员可对受管容器执行控制操作；
- 提供运行时快照、概览、趋势和自动刷新。

### 6. 统一日志中心和审计日志

新增 `backend/app/services/log_center.py`、`log_retention.py`、`backend/app/api/v1/endpoints/logs.py` 和日志中心页面：

- 记录 API、模型调用、沙箱、任务、认证和管理操作日志；
- 支持按级别、模块、用户、任务、时间范围筛选；
- 对密钥、Token 和敏感配置进行脱敏；
- 记录配置变更前后差异；
- 支持日志导出和保留期清理；
- 请求日志支持请求 ID、来源 IP、User-Agent 等上下文。

### 7. 服务器端报告、报告任务和 Finding 翻译

新增 `backend/app/services/audit_engine/reports.py`、`report_html.py`、`report_jobs.py`、`finding_translation.py` 和 `report_options.py`：

- 服务器端统一生成 Markdown、JSON、HTML 和 PDF 报告；
- 支持模板导出选项，例如是否包含代码片段、修复建议、元数据和紧凑模式；
- 新增异步报告任务，生成过程不影响任务执行；
- 报告导出文件名统一并适配浏览器下载；
- 支持 Finding 字段翻译和翻译缓存，避免前端重复渲染不一致；
- 支持报告语言跟随当前界面语言；
- 人民币成本估算和 Token 用量展示。

### 8. 账户、注册审批和权限增强

新增或增强以下用户能力：

- 用户名/工号登录；
- 邮箱改为可选，不再强制依赖邮箱；
- 公开注册开关和注册审批状态；
- 默认管理员初始化（未配置引导变量时创建 `admin`）；
- 首次登录强制修改初始密码；
- 管理员重置密码脚本及容器内命令；
- 账户禁用、降权后旧会话失效；
- 项目成员唯一性约束、成员搜索和成员候选查询；
- 任务创建者、所属项目和系统管理员可见性控制。

### 9. VulnGym 评测入口

新增 `backend/eval/vulngym.py` 和对应测试：

- 在 Tencent VulnGym 数据集上评测不同 DeepAudit 引擎模式；
- 支持 `standard`、`deep_joern`、`deep_codeql` 等模式；
- 支持按 advisory、仓库快照和引擎过滤；
- 支持设置最大切片数，便于控制大规模评测成本；
- 将 DeepAudit Finding 映射到 VulnGym 评分格式；
- 输出 JSON 和 Markdown 评测报告；
- 支持通过官方 evaluator 计算 advisory recall 和 entry recall。

### 10. Java 安全规则包

在 `docker/sandbox/rules/semgrep/java/deepaudit/` 新增 Java 安全规则包，覆盖：

- Fastjson 不受信反序列化；
- Freemarker / Velocity 不受信模板；
- JDBC 硬编码凭据；
- Log4j 用户输入日志；
- Multipart 原始文件名路径问题；
- MyBatis XML / 注解中的 `${}` 注入；
- OXM Unmarshaller 不受信输入；
- 敏感 Header 输出；
- Session 属性名和属性值注入；
- Shiro 硬编码密钥；
- Spring Controller / ModelAndView 视图注入；
- System.setProperty 不可信值；
- 不受信文件删除；
- RSA 弱密钥长度；
- XStream fromXML 不安全反序列化。

---

## 增强的能力

### 1. 审计引擎与任务的统一

- 所有任务统一到 `AgentTask` 模型；
- 移除旧版 `audit_tasks`、`audit_issues`、旧任务端点和旧任务页面；
- 新任务统一支持 `analysis_mode`、`engine_mode`、`audit_profile`、`target_files`、`exclude_patterns`、`token_budget`、`timeout_seconds`；
- 任务运行增加显式 `outcome` 记录，失败原因可区分；
- 上下文 artifact 采用内容哈希外置存储，恢复时按引用回填；
- 事件、检查点和黑板状态采用增量持久化，减少长任务写放大。

### 2. 源码片段锚定与 HardGate 升级

在 `backend/app/services/audit_engine/blackboard/hard_gate.py` 中新增确定性源码锚定：

- 当前文件规范化行精确匹配；
- 当前文件词法 Token 精确子序列匹配，忽略缩进、注释和空格差异；
- 使用 `symbol_name` 消歧重复片段；
- 当前文件无法匹配时，在切片目标文件范围内做唯一跨文件重定位；
- 原 `±3` 行局部修复保留；
- 多候选或无法唯一确认时标记 `ambiguous`，不静默猜测；
- 锚定后再执行严格 HardGate 校验；
- 原始位置和锚定位置分别持久化，便于统计和排障；
- 锚定失败时把候选位置返回给 Hunter，减少无效重试；
- 防止模型伪造 `anchor` 元数据。

### 3. 审计运行时与上下文管理

- 新增内容寻址上下文 artifact，避免检查点 JSON 重复内嵌大文本；
- 新增增量事件 Journal，提高长任务事件提交效率；
- 新增任务级缓存，减少重复索引和重复模型分析；
- 新增运行时 SSE 事件适配层；
- 上下文管理器支持稳定前缀、工具输出截断、artifact 分页读取和历史压缩；
- 增强 Token 预算、阶段预算和断点恢复的协调；
- 增强 Critic / Verifier 恢复时的状态一致性；
- 改进 Hunter / Critic / Verifier 的中断、超时和错误分类。

### 4. 深度引擎 Joern / CodeQL 增强

- 升级 Joern 到 v4.0.721 平台归档；
- 支持 `DOWNLOAD_PROXY` 构建下载代理；
- Joern 查询输出使用明确起止 sentinel，忽略诊断信息和中间非 JSON 输出；
- 为 Joern JNI 场景允许可执行 tmpfs；
- 调整 CodeQL 分析资源、内存/磁盘策略和查询包权限；
- 深度引擎错误输出更容易定位到具体阶段和原因；
- 新增沙箱资源限额配置，支持在 Web 后台调整内存、CPU 和进程数。

### 5. 模型服务与安全

- 公共模型配置限制为管理员可修改；
- 用户私有配置与公共配置隔离；
- 模型端点允许列表支持部署级和管理员级配置；
- 规范化 OpenAI 兼容 URL，避免重复 `/v1` 或路径缺失；
- 兼容 Ollama 的 OpenAI 兼容接口；
- 每次请求隔离 LLM 适配器实例；
- 结构化返回端点策略错误和模型测试结果；
- 强化请求日志、导出日志和配置日志中的密钥脱敏。

### 6. 项目、任务和前端体验

- 重构仪表盘、项目管理、任务列表、Agent 审计工作台、设置、规则和提示词管理页面；
- 项目卡片展示任务数、Finding 数和平均质量分；
- 任务列表支持按项目、创建者、状态、时间搜索和分页；
- 项目详情增加任务、问题、报告成员等分区；
- 默认使用系统主题，替换像素字体为 Inter 和 JetBrains Mono；
- 生成 OpenAPI 对应的 TypeScript API 类型；
- 优化错误页、离线检测、登录自动填充提交和暗色/亮色主题；
- 统一历史记录、日志、报告导出和设置页面的浏览器布局。

### 7. 资源与并发治理

- Worker 支持总并发和交互式并发容量规划；
- 即时分析、文件扫描和 Agent 审计按资源类型独立调度；
- 任务队列支持资源槽位，避免同资源任务互相抢占；
- 支持按模型配置 Profile 限制并发；
- 支持清理过期任务、事件、检查点和日志；
- 数据库连接池、健康检查、Worker 租约和停止超时可配置。

---

## 修复的问题

### 1. 任务与 Worker 相关问题

- 修复任务删除只删除主记录、遗留运行记录、事件、检查点和上下文 artifact 的问题；
- 修复删除运行中队列任务可能破坏 Worker 租约的问题；
- 修复 Worker 实例 ID 超出 32 位存储范围的问题；
- 修复 Worker 崩溃或租约过期后任务无法恢复的问题；
- 修复任务被取消后后台仍继续运行的问题；
- 修复扫描器在数据库刷新期间无法响应取消的问题；
- 修复即时分析记录删除条件不严谨导致误删运行中任务的问题；
- 修复任务恢复、自动重试和人工续跑之间的状态冲突。

### 2. ZIP、归档和部署相关问题

- 修复 ZIP 提取时可能跟随符号链接的问题；
- 跳过 FIFO、设备、Socket 等特殊文件，防止异常文件进入工作区；
- 增加单文件大小、解压总大小、条目数量和压缩比限制，防止 ZIP 炸弹和磁盘耗尽；
- 在路径安全、重复路径、加密条目和文件类型检查完成后再执行跳过逻辑，避免恶意路径绕过；
- 修复压缩后工作区为空时仍创建错误任务的问题；
- 修复 Windows CRLF 导致 Docker entrypoint 脚本无法启动的问题；
- 增加后端健康检查和依赖服务健康依赖配置。

### 3. LLM 与 API 相关问题

- 修复 OpenAI 兼容 Base URL 尾斜杠和 `/v1` 缺失/重复问题；
- 修复 Ollama 接口兼容性；
- 修复模型测试接口错误信息不明确的问题；
- 修复模型配置隔离不足、用户可修改公开配置的问题；
- 修复通用模型密钥与平台专用密钥解析顺序不清晰的问题；
- 修复服务不可用时前端重复刷新和错误信息缺失的问题。

### 4. 认证、RBAC 与项目相关问题

- 修复项目成员重复添加的问题，新增唯一约束；
- 修复项目成员搜索、候选成员和成员权限展示不一致的问题；
- 修复任务可见性与项目成员权限不一致的问题；
- 修复注册审批、禁用账户、角色降级后旧会话仍有效的问题；
- 修复管理员重置密码后旧登录会话未失效的问题；
- 修复默认管理员初始化、密码过期和首次登录强制改密之间的状态问题；
- 修复公开注册、用户名/工号登录和可选邮箱的兼容性问题。

### 5. 审计引擎相关问题

- 修复模型证据行号漂移后 HardGate 直接失败、正确 Finding 被丢弃的问题；
- 修复重复片段无法区分、跨文件证据挂错文件的问题；
- 修复 Architect 生成超大切片时未按信号/文件限制拆分的问题；
- 修复信号分诊错误信息不足、批量 triage 难以核查的问题；
- 修复自定义规则默认值被忽略的问题；
- 修复规则和提示词快照未正确鉴权的问题；
- 修复 OSV 公告与依赖在归一化阶段匹配歧义的问题；
- 修复 Joern 输出中夹带诊断文本导致 JSON 解析失败的问题；
- 修复 Joern JNI 在严格 tmpfs 权限下无法加载本地库的问题；
- 修复 CodeQL 资源不足和查询包权限不正确的问题；
- 修复断点恢复、检查点写入和上下文压缩可能导致状态不一致的问题。

### 6. 报告、日志和前端相关问题

- 修复 WeasyPrint 缺少系统库时 PDF 导出直接失败的问题，增加 Headless Browser 回退；
- 修复报告导出选项、命名和内容格式在前后端不一致的问题；
- 修复报告预览和导出语言跟随界面语言不一致的问题；
- 修复客户端重新渲染报告导致内容过滤不一致的问题；
- 修复审计日志、模型调用日志和沙箱日志缺少统一入口的问题；
- 修复部分 UI 暗色/亮色主题对比度、图表裁切、提示消息和错误页面重复刷新问题；
- 修复登录页浏览器自动填充后无法可靠提交的问题。

---

## 系统架构

<img src="docs/assets/README-show/architecture.svg" alt="DEEPAUDIT v5.0.0 核心审计引擎架构" width="100%">

*核心审计引擎架构。生产部署中的 PostgreSQL 任务队列、独立 Worker、Runtime Monitor 与日志中心见下方部署架构。*


```text
React + TypeScript 前端
        │
        ▼
FastAPI API（认证 / 项目 / 任务 / SSE / 报告 / 日志 / 运行时监控）
        │
        ├──────────────► Redis（事件广播 / 取消信号 / 运行时通知）
        │
        ├──────────────► PostgreSQL（用户 / 项目 / Finding / 任务队列 / 租约 / 事件 / 检查点）
        │
        ▼
Worker 进程（队列消费 / 租约续期 / 重试 / 保留期清理 / 沙箱清理）
        │
        ▼
Audit Engine v2
  ├─ Layer A：Tree-sitter / FTS5 / 调用图 / LSP / 离线 SAST
  ├─ Layer B：Joern CPG / CodeQL（可选）
  ├─ Multi-Agent：Baseline → Architect → Hunt → Critic → Verifier → Report
  ├─ HardGate：源码锚定 + 词法校验 + 证据链校验
  └─ Sandbox：Docker 隔离 / 断网 / 非 root / 资源限制
        │
        ▼
报告（Markdown / JSON / HTML / PDF）、Runtime Monitor、日志中心
```

核心模块路径：

| 路径 | 作用 |
| --- | --- |
| `backend/app/worker.py` | 独立 Worker 入口、并行槽位、租约续期、清理循环 |
| `backend/app/services/task_queue.py` | PostgreSQL 队列、租约、优先级、资源槽位 |
| `backend/app/services/instant_analysis.py` | 即时分析队列和持久化 |
| `backend/app/services/audit_engine/` | 审计引擎、Agent、工具、沙箱、黑板和持久化 |
| `backend/app/services/audit_engine/fast_scan.py` | 文件级快速扫描 |
| `backend/app/services/llm/` | LLM Profile、适配器、模型发现、缓存和推理策略 |
| `backend/app/services/runtime_monitor.py` | 运行监控、容器与服务状态 |
| `backend/app/services/log_center.py` | 统一日志中心和审计日志 |
| `backend/app/services/report_jobs.py` | 异步报告导出 |
| `backend/eval/vulngym.py` | VulnGym 评测入口 |
| `frontend/src/` | React 前端、工作台、管理页、监控和报告 UI |

---

## 快速开始

### 环境要求

- Python 3.11+
- [uv](https://docs.astral.sh/uv/)
- Node.js 20+ 和 pnpm
- Docker 与 Docker Compose
- PostgreSQL 15（Compose 已包含）
- Redis 7（Compose 已包含）

### 方式一：阿里云 ACR 预构建镜像（推荐）

仅使用预构建镜像时只需 Docker 与 Docker Compose。以下镜像均为 **linux/amd64**，仓库公开读取，无需登录阿里云 ACR：

```bash
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-backend:5.0.0
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-frontend:5.0.0
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:5.0.0
```

按需拉取语言扩展：

```bash
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:jvm-go-5.0.0
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:native-5.0.0
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:deep-5.0.0
```

其中 `deep-5.0.0` 仅包含 Joern，不包含 CodeQL；CodeQL 需要按许可在本地使用 `--with-codeql` 构建。

使用生产清单启动：

```bash
curl -fsSL https://raw.githubusercontent.com/liukun03/DeepAudit/master/docker-compose.prod.yml -o docker-compose.prod.yml
# 先配置 SECRET_KEY、管理员初始化变量和 LLM 配置
docker compose -f docker-compose.prod.yml up -d
```

`docker-compose.prod.yml` 和 `docker-compose.prod.cn.yml` 都已指向上述 ACR 的 `5.0.0` 镜像。

### 方式二：克隆源码并使用 Docker Compose 构建

```bash
git clone https://github.com/liukun03/DeepAudit.git
cd DeepAudit
cp backend/env.example backend/.env
```

编辑 `backend/.env`，至少设置：

```dotenv
SECRET_KEY=<openssl rand -hex 32 生成的持久化密钥>
LLM_PROVIDER=openai
LLM_MODEL=<模型 ID>
LLM_API_KEY=<模型密钥>
```

然后启动：

```bash
docker compose up -d --build
docker compose ps -a
```

前端默认访问地址：`http://localhost:3000`，后端 API：`http://localhost:8000`，健康检查：

```bash
curl http://localhost:8000/health
curl http://localhost:8000/health/ready
```

如果没有设置 `BOOTSTRAP_ADMIN_EMAIL` 和 `BOOTSTRAP_ADMIN_PASSWORD`，且系统中没有可用管理员，首次启动会创建默认管理员：

- 用户名：`admin`
- 初始密码：`Admin@12345678`

首次登录后请立即修改密码。生产环境建议同时配置这两个引导变量，并将 `PUBLIC_REGISTRATION_ENABLED=false` 关闭公开注册。

### 方式三：本地源码开发

1. 启动基础设施：

```bash
docker compose up -d db redis
```

2. 构建基础沙箱镜像：

```bash
bash docker/sandbox/build.sh base
```

3. 启动后端：

```bash
cd backend
uv sync
uv run alembic upgrade head
uv run uvicorn app.main:app --reload
```

4. 启动前端（另开终端）：

```bash
cd frontend
pnpm install
pnpm dev
```

开发模式下前后端默认通过 Vite 代理访问 `/api/v1`。

### 生产部署

生产部署使用阿里云 ACR 的 `deepaudit-backend:5.0.0`、`deepaudit-frontend:5.0.0` 和 `deepaudit-sandbox:5.0.0`（linux/amd64），运行独立的 `db-migrate`、`backend`、`worker` 和 `frontend` 服务。`backend` 设置 `RUN_MIGRATIONS=false`，由 `db-migrate` 执行迁移；Worker 负责消费队列任务。具体部署、镜像和健康检查说明见 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)。

---

## 配置重点

配置模板位于 `backend/env.example`，完整说明见 [docs/CONFIGURATION.md](docs/CONFIGURATION.md)。

### 任务执行

```dotenv
TASK_EXECUTION_MODE=queue
WORKER_CONCURRENCY=2
WORKER_INTERACTIVE_CONCURRENCY=1
WORKER_MAX_ATTEMPTS=2
WORKER_LEASE_SECONDS=120
WORKER_SHUTDOWN_TIMEOUT_SECONDS=45
```

### 模型服务

```dotenv
LLM_PROVIDER=openrouter
LLM_MODEL=deepseek/deepseek-v4.1-flash-1017
LLM_API_KEY=
OPENROUTER_API_KEY=
LLM_BASE_URL=https://openrouter.ai/api/v1
MODEL_ALLOWED_ENDPOINTS=
LLM_REASONING_EFFORT=high
```

### 报告与成本

```dotenv
USD_TO_CNY_RATE=7.2
```

### 保留期

```dotenv
TASK_EVENT_RETENTION_DAYS=0
TASK_CHECKPOINT_RETENTION_DAYS=0
TASK_RETENTION_INTERVAL_SECONDS=3600
```

### 沙箱资源

沙箱默认断网、非 root、丢弃 Linux capabilities 并禁止提权。内存、CPU 和进程数在管理员后台“系统配置 → 运行与资源 → 沙箱资源限额”中配置，保存后对新任务生效。

---

## 测试与验证

### 后端

```bash
cd backend
uv sync
uv run pytest tests/audit_engine/ tests/test_security_regressions.py -q
```

### 前端

```bash
cd frontend
pnpm install
pnpm test
pnpm build
```

### 代码风格

```bash
cd backend
uv run ruff check app tests
uv run ruff format --check app tests

cd ../frontend
pnpm lint
pnpm type-check
```

---

## 升级注意事项

1. **v5 升级前务必备份 PostgreSQL 和上传文件目录。**
2. 迁移 `026_drop_legacy_audit_tables` 会删除旧版 `audit_tasks` 和 `audit_issues` 数据，不再提供旧任务 API 和页面；请先导出需要保留的历史记录。
3. 生产环境请使用独立的 `worker` 服务和 `db-migrate` 迁移任务，API 不再在启动时重复执行迁移。
4. 已有部署必须保留原 `SECRET_KEY`，否则会破坏 JWT 会话和已保存凭据的解密。
5. 所有后端、Worker 和迁移容器必须使用同一个数据库、Redis 密码和 `SECRET_KEY`。
6. 沙箱镜像已统一使用 `deepaudit/sandbox-*` 命名；升级后请确认基础镜像和按需语言扩展镜像均已重新准备。
7. 旧版 v3 Agent 任务保留只读兼容，但新功能仅对 v2 引擎任务生效。

---

## 文档入口

- [系统架构](docs/ARCHITECTURE.md)
- [Agent 审计架构](docs/AGENT_AUDIT_ARCHITECTURE.md)
- [Agent 审计用户指南](docs/AGENT_AUDIT.md)
- [分析引擎概览](docs/ANALYSIS_ENGINE_OVERVIEW.md)
- [部署指南](docs/DEPLOYMENT.md)
- [配置说明](docs/CONFIGURATION.md)
- [LLM 平台](docs/LLM_PROVIDERS.md)
- [安全工具与沙箱](docs/SECURITY_TOOLS_SETUP.md)
- [常见问题](docs/FAQ.md)

---

## 许可证与致谢

本项目基于 [lintsinghua/DeepAudit](https://github.com/lintsinghua/DeepAudit) 继续开发，原项目作者及贡献者保留了其原创工作的全部权利。本仓库的新增功能、增强能力、修复内容及文档遵循 [AGPL-3.0](LICENSE) 许可证。

如果你使用 DeepAudit，请同时遵守原项目的许可证和免责声明，并仅将其用于合法的安全研究、代码审计和已授权测试。
