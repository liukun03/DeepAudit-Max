# DeepAudit 分析引擎总览

> 适用版本：当前仓库实现。本文面向需要全面了解项目分析引擎现状的读者，覆盖三个引擎模式（standard / deep_joern / deep_codeql）的架构、协作机制、对比选型、部署与许可约束，以及当前演进方向。

---

## 1. 引擎全景

系统当前提供 **3 个引擎模式**，共享同一套基座，深度模式为**叠加**关系而非替换：

| 引擎模式 | 定位 | Layer B 后端 |
|---|---|---|
| `standard`（默认） | 快速/批量审计、CI 巡检 | 无 |
| `deep_joern` | 重点项目深度审计（无许可风险） | Joern CPG |
| `deep_codeql` | 高质量深度审计（有许可前提） | CodeQL 数据库 |

**关键设计**：三个模式都完整运行 Layer A（基座）+ 六阶段 Agent 流水线；选深度模式不会丢失 standard 的任何能力。Layer B 构建失败时自动降级回 Layer A 并记录警告，任务不会失败。

```
┌────────────────────────────────────────────┐
│ Layer A（所有模式共享，不可关闭）             │
│ Tree-sitter AST 索引 + SQLite FTS5 + 调用图 │
│ + 按需 LSP + 8 类离线 SAST 工具             │
└──────────────────┬─────────────────────────┘
                   │ 按需叠加（仅深度模式）
┌──────────────────┴─────────────────────────┐
│ Layer B（可选深度层）                        │
│ deep_joern  → Joern CPG 跨文件污点追踪      │
│ deep_codeql → CodeQL 数据库 + 官方查询套件  │
└──────────────────┬─────────────────────────┘
                   │
┌──────────────────┴─────────────────────────┐
│ 六阶段 Agent 流水线（所有模式共享）          │
│ Baseline → Architect → Hunting(并行)        │
│ → Critic → Verification → Report            │
│ + HardGate 源码硬校验 + Token 预算控制       │
│ + 黑板共享状态 + 断点续跑                    │
└────────────────────────────────────────────┘
```

引擎可用性由管理员在系统设置中按开关控制（`enabled_engines`），**默认仅启用 standard**；新建任务只能从已启用集合中选择。

---

## 2. 共享基座：Layer A + 六阶段流水线

### 2.1 总体数据流

```
仓库 / 上传 ZIP
   │
   ▼
Phase 1 · Baseline（确定性层，不消耗 LLM token）
   Workspace Loader → CodeIndex（Tree-sitter 多进程解析）
   PersistentSandbox + SQLite 任务级索引（files/symbols/imports/call_edges/FTS5）
   BaselineSastRunner（8 类工具并行离线扫描）
   归一化 → 去重 → AuditBlackboard
   │
   ▼
Phase 2 · Architect（LLM）：读仓库地图 → 项目污点规范 / 入口点 / 切片建议
Phase 3 · Hunting（LLM 并行）：每切片一个 Hunter + 工具集；可选流式 Critic
Phase 4 · Critic（LLM）：独立复核 accepted / downgraded / rejected_fp
Phase 5 · Verification（LLM + 沙箱）：tier_a_poc / tier_b_script / tier_c_static
Phase 6 · Reporting：Markdown / JSON / HTML / PDF 四格式报告
```

### 2.2 组件清单与职责

#### 基础设施层

| 组件 | 代码位置 | 职责 |
|---|---|---|
| Workspace Loader | `audit_engine/workspace_loader.py` | 安全加固的工作区准备（Git 导入 / ZIP 解包、排除规则） |
| PersistentSandbox | `sandbox/manager.py` | 任务级 Docker 容器：断网隔离（`network_mode: none`）、内存/CPU/进程限额、只读根；扫描与验证共用 |
| SandboxImageRouter | `sandbox/router.py` | 按语言和引擎模式路由镜像（base / jvm-go / native / deep）；深度模式选 deep 镜像，缺失时回退 base 并告警 |

#### 索引层（引擎地基）

| 组件 | 代码位置 | 职责 |
|---|---|---|
| CodeIndex | `intelligence/indexer.py` | Tree-sitter 多进程并行解析，构建任务级 SQLite 索引 |

| SQLite 表 | 内容 | 用途 |
|---|---|---|
| `files` | 文件、语言、风险分、目录 | 仓库地图、高风险文件排序 |
| `symbols` | 符号、声明位置、父子关系、入口点标记 | 符号导航、entrypoint 切片 |
| `imports` | 导入关系（含已解析目标文件） | 跨文件定位 |
| `call_edges` | 调用边（caller→callee，含置信度） | **调用图，Agent 追调用链的核心依据** |
| `symbol_fts` | FTS5 全文虚拟表 | 符号模糊查找 |

#### 智能服务层（Agent 统一查询门面）

| 组件 | 代码位置 | 职责 |
|---|---|---|
| CodeIntelligenceService | `intelligence/service.py` | Layer A 门面：索引读同步，沙箱搜索/LSP 异步 |
| SandboxSearchEngine | `intelligence/search.py` | ripgrep 文本搜索 + ast-grep 结构化搜索 |
| LSPBridge | `intelligence/lsp_bridge.py` | 按需 LSP：goto_definition / find_references / find_implementations / call_hierarchy |
| read_code | `service.py` | 行区间 / 符号 / outline 三种读法，避免整文件进上下文 |

#### 基线扫描层（Phase 0 确定性信号）

| 组件 | 代码位置 | 职责 |
|---|---|---|
| BaselineSastRunner | `sast/runner.py` | 沙箱内并行调度 8 类工具，按语言路由 |
| normalizer | `sast/normalizer.py` | 异构输出（JSON/SARIF）统一为 `SastSignal` |
| deduplicate_signals | `sast/` | 信号级去重 |
| cache | `audit_engine/cache.py` | 双层缓存：**基线 SAST** 键含 `project_id / 源指纹 / engine_mode / SAST 引擎 / interfile / 沙箱镜像 / 排除规则 / 目标文件 / 语言集`；**Architect 方案**（`architect_plan`）另含 `audit_profile / 目标漏洞类型` |

| 工具 | 覆盖 | 类型 |
|---|---|---|
| Semgrep / Opengrep | 全语言规则库（含 19 条自研 Java 规则包 `deepaudit-java-*`） | 模式匹配 SAST |
| Bandit | Python | 专项扫描 |
| Gosec | Go | 专项扫描 |
| Cppcheck + Flawfinder | C / C++ | 专项扫描 |
| PHPStan | PHP | 专项扫描 |
| Gitleaks | 全部 | 密钥泄漏检测 |
| OSV-Scanner | 依赖锁文件 | 组件漏洞（离线库随镜像烘焙） |

全部工具离线运行：Semgrep `--metrics=off`、Gosec `GOPROXY=off`、OSV `--offline`。

#### 共享黑板（全引擎协调枢纽）

| 数据域 | 写入者 | 含义 |
|---|---|---|
| `signals` | Baseline / Hunter / 规则工具 | SAST 信号（signal_id 级去重合并） |
| `slices` | Slicer / Architect | 审计切片（状态机 pending→running→completed/…） |
| `findings` | Hunter | 候选发现 |
| `taint_spec` | Architect | 项目级污点规范（source/sink/sanitizer） |
| `function_summaries` | Agent | 函数摘要 |
| `defense_primitives` | Architect | 已识别防御机制 |
| `entry_points` | Architect / 索引 | 入口点 |
| `custom_rules` | Hunter | 自定义规则产物 |

组件间不直接互相调用业务逻辑，全部通过黑板读写统一状态（`blackboard/store.py`）；支持增量 delta 快照，是断点续跑与多 Agent 并行的基础。

#### 切片层（并行调度单元）

`agents/slicer.py` 的 RiskWeightedSlicer 把信号聚类为审计切片：

| 类型 | 聚合依据 |
|---|---|
| `sast_cluster` | 目录 × CWE/规则族 |
| `entrypoint_module` | 入口点密集模块 |
| `sink_family` | 框架感知汇聚点（如 MyBatis mapper） |
| `variant_expansion` | 变体扩展 |

优先级 P0（critical/high）> P1 > P2，控制 Hunter 调度顺序。

#### Agent 协作层（六阶段状态机）

`agents/orchestrator.py` 驱动全流程；工具按角色装配（`tools/registry.py`）：

| 阶段 | 角色 | 工具集 | 职责 |
|---|---|---|---|
| Baseline | —（无 LLM） | — | 建索引 + 基线扫描 |
| Architect | architect | 源码四件套 + ast-grep + 黑板 | 产出污点规范、防御清单、切片建议 |
| Hunting | hunter × N 并行 | 同上 + 自定义规则 | 逐切片深挖，提交候选发现 |
| （流式） | critic | 同上 | 可选：Hunting 期间实时复核 |
| Critic | critic | 同上 | 独立复核：accepted / downgraded / rejected_fp |
| Verification | verifier | 源码 + 沙箱执行/HTTP | 三级验证 |

> 源码四件套 = RepoMapTool、CodeSearchTool、ReadCodeTool、SymbolNavTool。
> 深度模式下 Hunter/Critic 额外获得 `taint_query` 工具（见第 3/4 章）。

#### HardGate（反幻觉硬校验）

`blackboard/hard_gate.py`：用 Pygments 做词法级源码校验，Agent 提交的每个发现，其声称的文件/行号/代码片段必须在真实源码中匹配。**信任分级**：工具信号 > 过 HardGate 的 Agent 发现 > 沙箱验证结论。

#### 运行时协调

| 组件 | 代码位置 | 职责 |
|---|---|---|
| AuditTokenBudget | `agents/budget.py` | 全局 token 硬上限 + 阶段配额；Hunting 子配额，**自动预留约 20% 给 Critic/Verifier（下限 8 万 token、不超过总额一半）**；预算耗尽时未开始切片标记 `skipped_budget` |
| AuditGateway | `agents/budget.py` | LLM 网关：流式输出、预算检查、角色模型覆写 |
| TaskEventBus | `runtime/` | 进度事件实时推送前端 |
| 检查点/断点续跑 | `orchestrator.py` | 每阶段落 checkpoint；崩溃后从黑板快照恢复，已完成 Hunter 不重跑 |

#### 报告层

`reports.py` / `report_html.py` / `report_options.py`：生成 **Markdown / JSON / HTML / PDF** 四格式报告，支持代码片段/修复建议/元数据开关与紧凑模式。

#### 轻量旁路

`fast_scan.py`：面向小改动/小项目的逐文件轻量扫描，不建完整索引，与完整流水线按任务模式二选一。

### 2.3 一条信号的生命周期（组件如何接力）

```
1. Semgrep 命中 executeQuery("SELECT ... " + input)
2. normalizer 归一化为 SastSignal
3. 去重后写入 AuditBlackboard
4. Slicer 聚成切片 "CWE-89 in src/dao"（P0）
5. Hunter 领取切片：read_code / code_search / call_edges 追调用链
6. 发现 request.getParameter() → 拼接 → executeQuery()
7. 提交 CandidateFinding（HardGate 校验源码片段真实存在）
8. Critic 复核 → accepted
9. Verifier 沙箱跑 PoC → tier_b_script
10. Reporting 汇总输出
```

---

## 3. deep_joern：Joern CPG 深度引擎

### 3.1 定位与工作原理

在 Layer A 基线扫描完成后，`_prepare_taint()` 创建 `JoernBackend` 并构建代码属性图（CPG），随后运行污点分析，把完整数据流路径归一化为信号写入黑板：

```
Phase 0 基线扫描（standard 全流程不变）
   → joern-parse /workspace → /work/.joern/cpg.bin（默认 300s 超时，带 building 标记防止半成品）
   → 编译 Scala 查询脚本（内置默认模型 + Architect 的项目污点规范）
   → joern --script 执行 → JSON 哨兵输出解析为 TaintFlowPath
   → 每条路径 = 完整步骤链（文件:行号:符号 + 代码片段）
   → 归一化信号写入黑板（按 rule_id + sink 位置去重合并，路径证据追加进 message）
```

交互能力：Hunter/Critic 获得额外的 `taint_query` 工具，可按任意 source/sink/sanitizer 正则即时查询数据流（单次默认最多 15 条），用于针对性验证。

### 3.2 内置污点模型

| 类别 | 模式 |
|---|---|
| Source | `input / raw_input / readLine / gets / getParameter / getHeader / FormValue / QueryParam`；C/C++ 另有 `recv / recvfrom` |
| Sink | SQL 注入（CWE-89）：`executeQuery / execute / rawQuery` 等；命令注入（CWE-78）：`system / popen / execCommand` 等；HTML 注入（CWE-79）：`sendHtml / setHtml` 等 |
| Sanitizer | `htmlspecialchars / htmlentities / escapeHtml4` |

Architect 阶段产出的项目级 `taint_spec` 会在原有默认模型之上**追加**项目特有的 source/sink/sanitizer。

### 3.3 语言支持

CPG 前端：C/C++（NEWC）、Java（JAVASRC）、Kotlin、JavaScript/TypeScript（JSSRC）、Python、Go、PHP、Ruby、C# —— 共 12 种语言名映射 9 个前端。

**混合语言限制**：Joern 为仓库构建单一 CPG 时自动选择**一个**前端（代码中有明确处理与警告），跨语言边界的数据流追不到；主力语言单一的仓库收益最大。

### 3.4 许可与部署

- **许可证：Apache-2.0**，任何使用场景（含商业私有代码）无限制
- 沙箱镜像：`qzaudit/sandbox-deep:latest`，**有预构建镜像**，可 `docker save/load` 离线导入
- 资源：建议沙箱内存 ≥4GB；CPG 构建是前置耗时步骤，任务内可复用（`cpg.bin` + 完整性标记）

### 3.5 优点与局限

| 优点 | 局限 |
|---|---|
| 完整跨文件 source→sink 路径，给 Critic/Verifier 可核查证据链 | CPG 构建有前置时间成本 |
| Apache-2.0，无许可风险 | 混合语言仓库只能选一个前端 |
| 语言覆盖广（含 PHP/Ruby，CodeQL 不支持 PHP） | source/sink 用正则匹配，动态语言误报率高于类型化建模 |
| 支持交互式 taint_query 按需追踪 | 默认 sink 模型集较窄（三类注入），依赖 Architect 扩展 |
| CPG 任务内复用 | 深度镜像体积较大 |

---

## 4. deep_codeql：CodeQL 深度引擎

### 4.1 定位与工作原理

在 Layer A 基线扫描完成后，`CodeQLBackend` 按语言创建 CodeQL 数据库并运行官方安全查询套件：

```
Phase 0 基线扫描（standard 全流程不变）
   → 按检测语言逐个 codeql database create（编译型语言 --build-mode=none；Go 有 untraced 回退）
   → 逐语言 codeql database analyze：
       {family}-security-extended.qls 官方查询套件
       + MaD 模型扩展包（deepaudit/project-taint，由 Architect 污点规范编译）
       --no-download（禁止运行时联网下载查询包）
       --sarif-add-snippets
   → SARIF threadFlow 解析为 TaintFlowPath + 信号（在真实 sink 位置归一化）
   → 写入黑板，与基线信号统一进入切片/复核/验证流程
```

交互能力：同样提供 `taint_query`，但对 CodeQL 是在已缓存的 SARIF 结果上按正则过滤 source/sink/sanitizer，不重新执行查询。

### 4.2 语言支持

语言 ID：C/C++（cpp）、C#、Go、Ruby、Java/Kotlin（java-kotlin）、JavaScript/TypeScript、Python —— 12 种语言名映射 7 个 ID。

**已知短板**：
- 无 PHP 抽取器（Joern 支持）
- no-build Java 抽取模式**排除 Kotlin 源码**（代码中有显式警告）
- MaD 建模要求具体的 owner/method 名或字面量 alternation，正则模式多数无法表达（会报错或降级为 warning）
- 部分 CLI 版本不兼容 `--build-mode=none`，仅 Go 有 untraced 回退，其他语言直接跳过

### 4.3 许可与部署

- **许可证：GitHub CodeQL CLI 独立条款**——符合条件的开源项目与学术研究免费；**商业私有仓库需要 GitHub Advanced Security（Code Security 权益）授权**。前端任务创建界面会显示许可证提示
- 沙箱镜像：**无预构建发布镜像**（路由器对 deep_codeql 跳过预发布查找），必须在联网机执行 `bash docker/sandbox/build.sh deep --with-codeql` 自行构建，再离线导入
- 资源：逐语言建库 + 逐语言串行分析，三者中最慢；建议 ≥4GB
- 技术上完全支持离线运行（`--no-download`），无联网强制校验；许可是合规问题而非技术问题

### 4.4 优点与局限

| 优点 | 局限 |
|---|---|
| 官方查询套件，分析质量与误报控制最佳 | **许可是最主要约束**（私有代码需 GHAS） |
| 类型化 MaD 建模（owner/method/参数位置），精确度高 | 无预构建镜像，必须自行构建 |
| SARIF 输出自带代码片段，路径定位精确 | 无 PHP；Kotlin 受限；MaD 正则不可表达 |
| 支持项目级污点建模扩展 | 逐语言建库+串行分析，耗时最长 |

---

## 5. 三引擎对比与选型

| 维度 | standard | deep_joern | deep_codeql |
|---|---|---|---|
| 定位 | 快速/批量/CI | 重点项目深度审计 | 高质量深度审计（需授权） |
| 跨文件污点分析 | ❌（仅 Opengrep interfile 实验性） | ✅ 完整路径 | ✅ 完整路径 |
| 分析质量/误报 | 模式级，覆盖广 | 路径级，正则建模 | 路径级，类型化建模，最优 |
| 语言覆盖 | 全部（工具按语言路由） | 12 种（含 PHP/Ruby） | 12 种（无 PHP，Kotlin 受限） |
| 速度/资源 | 快，1GB 内存 | 建 CPG，≥4GB | 逐语言建库，最慢，≥4GB |
| 沙箱镜像 | base（预构建） | deep（预构建，可离线导入） | **必须本地构建** |
| 许可证 | 全部宽松开源 | **Apache-2.0 无限制** | ⚠️ 私有代码需 GHAS |
| 默认状态 | ✅ 默认启用 | 需管理员开启 | 需管理员开启 |

**选型建议**：

| 场景 | 推荐 |
|---|---|
| 日常审计、CI 集成、大仓库批量 | standard |
| 商业私仓需要跨文件污点分析 | deep_joern（唯一无许可风险的深度引擎） |
| 合格开源项目、追求最低误报 | deep_codeql |
| 内网离线部署 | standard + deep_joern（合规且全离线就绪） |

---

## 6. 结果一致性机制

不同引擎的**信号层**覆盖面不同（这是互补特性，非缺陷），但**判定层**完全统一：

```
任意引擎的原始输出
   → 统一归一化为 SastSignal（normalizer）
   → signal_id 级去重合并（同一位置多引擎命中时证据合并，不重复报告）
   → 同一黑板 → 同一切片器 → 同一 Critic/Verifier 流程 → 同一 HardGate
   → 报告口径一致
```

即：无论用哪个引擎，最终报告的严重级别、验证等级、判定流程完全一致，差异只体现在信号覆盖面。

---

## 7. 关键配置项

| 配置 | 默认值 | 说明 |
|---|---|---|
| `engine_mode` | `standard` | 引擎模式选择；受管理员 `enabled_engines` 集合约束 |
| `enabled_engines` | 仅 standard | 管理员在系统设置中按开关控制各引擎可用性 |
| `max_concurrency` | 6（1–16） | Hunter 并行度 |
| `token_budget` | 0（不限） | 全局 token 硬上限；Hunting 子配额 + 约 20% 复核预留 |
| `timeout_seconds` | 不限 | 任务总时长 |
| `agent_timeout_seconds` | 1800 | 单 Agent 时长上限 |
| `tool_timeout_seconds` | 60 | 单次工具调用时长上限 |
| `enable_verifier` | true | 是否启用 Phase 5 |
| `verification_level` | `sandbox`（可选 `static`） | Verifier 是否可在沙箱执行 PoC/脚本 |
| `role_model_overrides` | 空 | 按角色（architect/hunter/critic/verifier）指定不同 LLM |
| `target_files` / `target_vulnerabilities` / `exclude_patterns` | 空 | 任务范围收敛；同时影响索引、扫描与缓存键 |
| `streaming_critic` | 可配 | Hunting 期间流式复核 |

---

## 8. 当前状态与演进方向

### 8.1 现状

- 三个引擎模式均已实现并联调，默认仅启用 standard
- 研究文档（`docs/research/ssa-to-syntaxflow-evaluation.md` 第十节，2026-12-28）给出当前产品约束下的决策：**后期不使用 deep_joern / deep_codeql，只保留 standard 单引擎架构**，通过小批量规则迁移（已固化 19 条 Java 规则）+ Agent 知识增强补覆盖
- 两个深度引擎目前保留为可选能力，定位是“历史可选”而非“推荐默认”

### 8.2 讨论中的优化方向

| 方案 | 内容 | 评价 |
|---|---|---|
| A. 维持现状 | 3 选项 + 管理员按需关闭 | 零改动；选择困难仍在 |
| B. 快速/深度两档 + 策略路由 | 用户只选“快速审计/深度审计”，深度后端由管理员一次性指定（默认 Joern；有 GHAS 授权可切 CodeQL） | **倾向方案**；选择简化为意图驱动，维护聚焦单一深度后端，许可决策上移到管理员级 |
| C. 仅保留深度二选一 | Joern / CodeQL 直接二选一，去掉 standard | 每个任务都付深度分析成本，批量/CI 场景不经济；CodeQL 许可问题变成产品问题 |

业界参照：GitHub Code Scanning 隐藏引擎、SonarQube 单引擎、Semgrep OSS/Pro 同引擎分层、编译器 `-O0/-O2` 意图驱动——主流范式是**暴露目标、隐藏机制**。

---

## 9. 代码目录速查

```
backend/app/services/audit_engine/
├── agents/            # orchestrator 六阶段、slicer、prompts、budget
├── blackboard/        # 共享黑板、HardGate、数据模型
├── intelligence/      # Layer A：CodeIndex、LSP、搜索、智能服务门面
│   └── backends/      # Layer B：joern.py / codeql.py / base.py（引擎后端）
├── sast/              # BaselineSastRunner、normalizer、custom_rules
├── sandbox/           # Docker 沙箱、镜像路由（base/jvm-go/native/deep）
├── tools/             # Agent 工具注册表（含深度模式 taint_query）
├── runtime/           # LLM 网关、事件总线、token 预算基类
├── pipeline.py        # 无数据库入口（worker 调用）
├── fast_scan.py       # 小项目轻量旁路
├── reports.py         # 报告生成
└── cache.py           # 基线/Architect 双层缓存

docker/sandbox/
├── Dockerfile.base    # base 镜像（含离线 OSV 漏洞库、规则包）
├── Dockerfile.jvm-go / native
├── Dockerfile.deep    # deep 镜像（Joern；--with-codeql 加入 CodeQL）
└── build.sh           # 镜像构建入口
```

---

*文档生成时间：2026-12-28，基于当前仓库代码整理并逐项核对。*
