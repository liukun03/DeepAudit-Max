# DeepAudit 标准分析引擎（standard）架构说明

> 适用版本：当前仓库实现。本文面向需要了解 standard 引擎内部组成与协作机制的读者。

---

## 1. 一句话概述

标准引擎 = **Layer A 确定性代码智能**（Tree-sitter 累引 + SQLite + 调用图 + 离线 SAST 工具矩阵）+ **六阶段多 Agent 对抗式审计流水线**，全程由共享黑板（Blackboard）协调状态、由 HardGate 做源码级硬校验、由 Token 预算系统约束成本，并支持断点续跑。

它不依赖任何深度分析后端（Joern CPG / CodeQL 数据库），是系统默认启用的引擎模式。

---

## 2. 总体架构

```
                    仓库 / 上传 ZIP
                          │
                          ▼
┌─────────────────────────────────────────────────────────────┐
│ Phase 1 · Baseline（确定性层，不消耗 LLM token）              │
│                                                             │
│  Workspace Loader ──→ CodeIndex（Tree-sitter 多进程解析）    │
│        │                    │                               │
│        ▼                    ▼                               │
│  PersistentSandbox      SQLite 任务级索引                    │
│  (Docker、断网、限额)    files / symbols / imports           │
│        │               call_edges / FTS5 全文索引           │
│        ▼                                                    │
│  BaselineSastRunner（8 类工具并行离线扫描）                   │
│        │                                                    │
│        ▼  归一化 → 去重                                      │
│  AuditBlackboard（信号写入黑板）                              │
└──────────────┬──────────────────────────────────────────────┘
               ▼
┌─────────────────────────────────────────────────────────────┐
│ Phase 2 · Architect（LLM）                                   │
│   读仓库地图 → 产出项目污点规范 / 入口点 / 切片建议           │
│                                                             │
│ Phase 3 · Hunting（LLM，多切片并行）                         │
│   每个审计切片一个 Hunter + 工具集，深挖并提交候选发现        │
│   └── 流式 Critic（可选）：边挖边复核，快速否决误报           │
│                                                             │
│ Phase 4 · Critic（LLM）                                      │
│   独立复核：accepted / downgraded / rejected_fp             │
│                                                             │
│ Phase 5 · Verification（LLM + 沙箱执行）                     │
│   三级验证：tier_a_poc / tier_b_script / tier_c_static      │
│                                                             │
│ Phase 6 · Reporting                                          │
│   汇总黑板上的确认发现，生成四格式报告                        │
└─────────────────────────────────────────────────────────────┘
```

**关键设计**：所有组件不直接互相调用业务逻辑，而是通过 **共享黑板** 读写统一状态；Agent 的一切结论必须通过 **HardGate** 的源码词法校验才算数。

---

## 3. 组件清单与职责

### 3.1 基础设施层

| 组件 | 代码位置 | 职责 |
|---|---|---|
| Workspace Loader | `audit_engine/workspace_loader.py` | 准备任务工作区（Git 导入 / ZIP 解包、排除规则） |
| PersistentSandbox | `audit_engine/sandbox/` | 任务级 Docker 容器：`network_mode: none` 断网隔离、内存/CPU/进程限额、只读根、任务标签；扫描与验证共用 |
| SandboxImageRouter | `sandbox/router.py` | 按语言路由沙箱镜像（base / jvm-go / native），镜像缺失时回退 base 并给出警告 |

### 3.2 索引层（引擎地基）

| 组件 | 代码位置 | 职责 |
|---|---|---|
| CodeIndex | `intelligence/indexer.py` | Tree-sitter 多进程并行解析源码，构建任务级 SQLite 索引；`build()` 原子替换内容 |

SQLite 索引表结构：

| 表 | 内容 | 用途 |
|---|---|---|
| `files` | 文件路径、语言、风险分、目录 | 仓库地图、高风险文件排序 |
| `symbols` | 符号名、声明位置、父子关系、是否入口点 | 符号导航、entrypoint 切片 |
| `imports` | 导入关系（含已解析目标文件） | 跨文件定位 |
| `call_edges` | 调用边：caller → callee（含置信度、已解析被调方） | **调用图，Agent 追调用链的核心依据** |
| `symbol_fts` | FTS5 全文虚拟表 | 符号模糊查找 |

### 3.3 智能服务层（Agent 的统一查询门面）

| 组件 | 代码位置 | 职责 |
|---|---|---|
| CodeIntelligenceService | `intelligence/service.py` | Layer A 门面（façade）：索引读同步、沙箱搜索/LSP 异步 |
| SandboxSearchEngine | `intelligence/search.py` | ripgrep 文本搜索 + ast-grep 结构化搜索 |
| LSPBridge | `intelligence/lsp_bridge.py` | 按需启动语言服务器：goto_definition / find_references / find_implementations / call_hierarchy |
| read_code | `service.py` | 三种读法：行区间 / 符号 / outline，避免整文件进上下文 |

### 3.4 基线扫描层（Phase 0 确定性信号）

| 组件 | 代码位置 | 职责 |
|---|---|---|
| BaselineSastRunner | `sast/runner.py` | 在沙箱内并行调度 8 类工具，按语言路由；超时/输出上限控制 |
| normalizer | `sast/normalizer.py` | 把各工具的异构输出（JSON/SARIF）统一为 `SastSignal` |
| deduplicate_signals | `sast/` | 信号级去重 |
| cache | `audit_engine/cache.py` | 双层缓存：**基线 SAST** 键含 `project_id / 源指纹 / engine_mode / SAST 引擎 / interfile / 沙箱镜像 / 排除规则 / 目标文件 / 语言集`；**Architect 方案**（`architect_plan`）另含 `audit_profile / 目标漏洞类型`。同代码重复任务直接命中 |

工具矩阵：

| 工具 | 覆盖 | 类型 |
|---|---|---|
| Semgrep / Opengrep | 全语言规则库（含 19 条自研 Java 规则包 `deepaudit-java-*`） | 模式匹配 SAST |
| Bandit | Python | 专项扫描 |
| Gosec | Go | 专项扫描 |
| Cppcheck + Flawfinder | C / C++ | 专项扫描 |
| PHPStan | PHP | 专项扫描 |
| Gitleaks | 全部 | 密钥泄漏检测 |
| OSV-Scanner | 依赖锁文件 | 组件漏洞（离线漏洞库，随镜像烘焙） |

全部工具离线运行：Semgrep `--metrics=off`、Gosec `GOPROXY=off`、OSV `--offline`。

### 3.5 共享黑板（全引擎协调枢纽）

| 组件 | 代码位置 | 职责 |
|---|---|---|
| AuditBlackboard | `blackboard/store.py` | 中央状态存储，Agent 通过工具读写而非互相传消息 |
| ArtifactStore | `blackboard/artifacts.py` | 工具产物、检查点输出留存 |
| blackboard_delta | `store.py` | 增量快照：只传变化记录，支撑断点续跑与前端同步 |

黑板数据域：

| 数据 | 写入者 | 含义 |
|---|---|---|
| `signals` | Baseline / Hunter / 规则工具 | SAST 信号（signal_id 级去重合并） |
| `slices` | Slicer / Architect | 审计切片（状态机 pending→running→completed/…） |
| `findings` | Hunter | 候选发现 |
| `taint_spec` | Architect | 项目级污点规范（source/sink/sanitizer） |
| `function_summaries` | Agent | 函数摘要 |
| `defense_primitives` | Architect | 已识别的防御机制 |
| `entry_points` | Architect / 索引 | 入口点 |
| `custom_rules` | Hunter | 自定义规则产物 |

### 3.6 切片层（并行调度单元）

| 组件 | 代码位置 | 职责 |
|---|---|---|
| RiskWeightedSlicer | `agents/slicer.py` | 把信号聚类成审计切片，决定 Hunter 火力分配与优先级 |

切片类型：

| 类型 | 聚合依据 |
|---|---|
| `sast_cluster` | 目录 × CWE/规则族 的同族信号 |
| `entrypoint_module` | 入口点密集的模块 |
| `sink_family` | 框架感知汇聚点（如 MyBatis mapper 接口对） |
| `variant_expansion` | 变体扩展 |

优先级：P0（critical/high 信号或 Phase 0 重点信号）> P1（medium / 风险标签）> P2。

### 3.7 Agent 协作层（六阶段状态机）

| 组件 | 代码位置 | 职责 |
|---|---|---|
| AuditOrchestrator | `agents/orchestrator.py` | 六阶段驱动、Agent 树管理、检查点、降级与预算联动 |
| prompts | `agents/prompts.py` | 各角色系统提示词 |
| assignments | `agents/assignments.py` | Architect 提案与切片的合并/改名/原子替换 |

各阶段角色与工具集（`tools/registry.py` 按角色装配）：

| 阶段 | 角色 | 工具集 | 职责 |
|---|---|---|---|
| Baseline | —（无 LLM） | — | 建索引 + 基线扫描 |
| Architect | architect | 源码四件套 + ast-grep + 黑板 | 读仓库地图，产出污点规范、防御清单、切片建议 |
| Hunting | hunter × N 并行 | 源码四件套 + ast-grep + 黑板 + 自定义规则 | 逐切片深挖，提交候选发现 |
| （流式复核） | critic | 同上 | 可选：Hunting 期间实时复核，快速否决 |
| Critic | critic | 同上 | 独立复核：accepted / downgraded / rejected_fp |
| Verification | verifier | 源码 + **沙箱执行/HTTP** | 三级验证：tier_a_poc / tier_b_script / tier_c_static |

> 源码四件套 = RepoMapTool、CodeSearchTool、ReadCodeTool、SymbolNavTool。

### 3.8 HardGate（反幻觉硬校验）

| 组件 | 代码位置 | 职责 |
|---|---|---|
| HardGate | `blackboard/hard_gate.py` | 用 Pygments 做词法级源码校验：Agent 提交的每个发现，其声称的文件/行号/代码片段必须在真实源码中匹配；字符串与可执行 token 分离处理，带配置文件后缀豁免 |

**信任分级**：工具信号 > Agent 发现（须过 HardGate）> 沙箱验证结论。Agent 说什么不算数，源码说了才算。

### 3.9 运行时协调

| 组件 | 代码位置 | 职责 |
|---|---|---|
| AuditTokenBudget | `agents/budget.py` | 全局 token 硬上限 + 阶段配额；Hunting 有子配额，**自动预留约 20% 给 Critic/Verifier（下限 8 万 token、不超过总额一半）**，防止前段烧光后段没额度；并发预留结算（in-flight reservation）；预算耗尽时未开始切片标记 `skipped_budget`，已完成成果保留 |
| AuditGateway | `agents/budget.py` | LLM 网关：流式输出、预算检查、角色模型覆写 |
| TaskEventBus | `runtime/` | 进度事件实时推送给前端 |
| 检查点/断点续跑 | `orchestrator.py` | 每阶段完成落 checkpoint；进程崩溃后从黑板快照恢复，已完成的 Hunter 不重跑 |
| ActivityLog / EventJournal | `activity_log.py` / `event_journal.py` | 任务事件日志与审计轨迹 |

### 3.10 报告层

| 组件 | 代码位置 | 职责 |
|---|---|---|
| Reports | `reports.py` / `report_html.py` / `report_options.py` | 汇总黑板上的确认发现，生成 **Markdown / JSON / HTML / PDF** 四格式报告，支持代码片段/修复建议/元数据开关与紧凑模式 |

### 3.11 轻量旁路（非完整流水线）

| 组件 | 代码位置 | 职责 |
|---|---|---|
| FastScan | `fast_scan.py` | 面向小改动/小项目的逐文件轻量扫描，不建完整索引；按任务模式与完整流水线二选一 |

---

## 4. 一条信号的生命周期（组件如何接力）

以 Semgrep 命中一处 SQL 拼接为例：

```
1. Semgrep 命中 executeQuery("SELECT ... " + input)
2. normalizer 归一化为 SastSignal
3. deduplicate_signals 去重后写入 AuditBlackboard
4. RiskWeightedSlicer 聚成切片 "CWE-89 in src/dao"（P0）
5. Hunter 领取切片：
   read_code / code_search / call_edges 逐层追调用链
6. 发现 request.getParameter() → 字符串拼接 → executeQuery()
7. 提交 CandidateFinding
   └─ HardGate 校验：声称的代码片段必须在源码中真实存在
8. Critic 独立复核：确认可利用性 → accepted
9. Verifier 在沙箱中运行验证脚本 → tier_b_script
10. Reporting 汇总输出
```

---

## 5. 关键协调机制汇总

| 机制 | 说明 |
|---|---|
| **黑板中心化** | 组件间不直接通信，全部通过黑板读写解耦——这是多 Agent 并行与断点续跑的基础 |
| **确定性优先** | 能用索引/规则解决的绝不烧 LLM：Tree-sitter、调用图、SAST 先行，LLM 只用于判断与推理 |
| **信任分级** | 工具信号 > 过 HardGate 的 Agent 发现 > 沙箱验证结论 |
| **预算保护** | Hunting 子配额 + 约 20% 复核预留，Critic/Verifier 永远有额度收尾 |
| **处处可降级** | 沙箱缺失 → 源码索引继续；LSP 不可用 → ripgrep/ast-grep 兜底；预算耗尽 → skipped_budget 状态保留已完成成果 |
| **原子替换** | Architect 提案在阶段间整体原子替换切片集，避免并发写坏状态 |
| **结果缓存** | 基线 SAST 按源指纹缓存，重复任务秒级命中 |

---

## 6. 关键配置项（standard 模式）

| 配置 | 默认值 | 说明 |
|---|---|---|
| `max_concurrency` | 6（范围 1–16） | Hunter 并行度；切片越多收益越明显 |
| `token_budget` | 0（不限） | 全局 token 硬上限；Hunting 用满子配额后 Critic/Verifier 仍可用预留份额收尾 |
| `timeout_seconds` | 不限 | 任务总时长；超时标记 `timed_out` |
| `agent_timeout_seconds` | 1800 | 单 Agent 时长上限 |
| `tool_timeout_seconds` | 60 | 单次工具调用时长上限 |
| `enable_verifier` | true | 是否启用 Phase 5 验证 |
| `verification_level` | `sandbox`（可选 `static`） | `sandbox` 允许 Verifier 在沙箱内执行 PoC/脚本；`static` 仅静态确认 |
| `role_model_overrides` | 空 | 按角色指定不同 LLM（architect / hunter / critic / verifier），可为省 token 让复核用轻量模型 |
| `target_files` / `target_vulnerabilities` / `exclude_patterns` | 空 | 任务范围收敛：只审指定文件/漏洞类型/排除目录；会同时影响索引、扫描与缓存键 |
| `streaming_critic` | 可配 | Hunting 期间流式复核，边挖边否决误报 |

## 7. 代码目录速查

```
backend/app/services/audit_engine/
├── agents/            # orchestrator 六阶段、slicer、prompts、budget
├── blackboard/        # 共享黑板、HardGate、数据模型
├── intelligence/      # CodeIndex 索引、LSP、搜索、智能服务门面
│   └── backends/      # Layer B 后端（standard 模式不使用）
├── sast/              # BaselineSastRunner、normalizer、custom_rules
├── sandbox/           # Docker 沙箱、镜像路由、配置模型
├── tools/             # Agent 工具注册表（按角色装配）
├── runtime/           # LLM 网关、事件总线、token 预算基类
├── pipeline.py        # 无数据库入口（worker 调用）
├── fast_scan.py       # 小项目轻量旁路
├── reports.py         # 报告生成
└── cache.py           # 基线缓存
```

---

*文档生成时间：2026-12-28，基于当前仓库代码整理。*
