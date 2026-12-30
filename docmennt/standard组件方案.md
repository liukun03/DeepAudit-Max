已把 standard 方案的完整组件栈摸清（含 `Dockerfile.base`、`sast/runner.py`、`intelligence/`、`requirements.txt`）。先给清单，再逐项评估是否最优、有无替代、该不该换。

> **评审说明（2026-12-25 核对当前仓库与本地实测）**
> 结论标记：✅ 合理 / ⚠️ 部分合理（需修正前提、补验证或调整优先级）/ ❌ 不建议（技术论据不成立或无收益）。
> **总体判断：⚠️ 部分合理。** “保留现有选型”的主线判断基本成立；但升级/新增项有 4 处关键论据与现状不符：FTS5 trigram 方案实际无效且会回归、osv-scanner v2 升级被低估为“换二进制”且忽略离线 DB 缺口、indexer 并行收益 3–6× 明显高估、标准档轻量 taint 直接列 P0 与上一版评估结论冲突且概念被夸大。另有若干细节事实错误（ripgrep 位置、phpstan 未安装、语言数、行号、seccomp）。

## 一、standard 方案组件清单

**Layer A：宿主侧确定性代码智能（Python 进程内）**

| 组件 | 版本/配置 | 用途 |
|---|---|---|
| Tree-sitter + language-pack | 0.25.2 / 0.13.0（pin） | AST 解析、符号表、调用图边（`call_edges`）、风险标签 |
| SQLite FTS5 | `tokenize='porter unicode61'` | 符号/代码全文索引（`symbol_fts`）、repo map、风险排名，每任务一个 `index.sqlite` |
| ripgrep（宿主） | — | `code_search(mode="rg")` 正则兜底 + PCRE2 二次兜底 |
| LSPBridge | 按需启动，timeout 8s | basedpyright / typescript-language-server / gopls / jdtls / clangd / rust-analyzer，经 docker exec 提供精确跳转/引用 |
| HardGateValidator | 自研 | 词法级证据校验（防幻觉行号/代码片段） |

> **核对注（Layer A）**：版本属实（`requirements.txt:247,255`）。但 **ripgrep 不在宿主**：`code_search(mode="rg")` 通过 `sandbox.exec(["rg", ...])` 在沙箱镜像内执行，`rg` 由 `Dockerfile.base:21` 安装，PCRE2 二次兜底也在同一沙箱（`intelligence/search.py:201-232`）。LSP 进程同样经 `docker exec`（`intelligence/lsp_bridge.py:290-307`）。

**Layer B：沙箱内离线扫描器（`deepaudit/sandbox-base` 镜像）**

| 组件 | 版本 | 用途 |
|---|---|---|
| semgrep + 本地规则集 | 从 `semgrep/semgrep-rules` 拷贝 13 种语言的 security 规则到 `/opt/rules/semgrep` | 主力 SAST，`--jobs=1`，timeout 120s |
| gitleaks | **8.18.2（2023-11，旧）** | 密钥泄露 |
| osv-scanner | **1.6.2（旧，v2 已出）** | 依赖漏洞（SBOM/lockfile） |
| bandit / gosec / cppcheck / phpstan | — | Python/Go/C/PHP 语言专用 |
| ast-grep（upx 压缩） | — | Hunter 自定义规则（custom rule 引擎） |

> **核对注（Layer B）**：
> - 规则目录实际是 **14 个语言目录**（python/javascript/typescript/java/go/php/c/cpp/csharp/ruby/rust/generic/dockerfile/yaml，`Dockerfile.base:82`），不是 13。
> - 各扫描器并非都随 base 镜像常驻：`gosec` 仅安装于 jvm-go 镜像（`Dockerfile.jvm-go:15-21`）、`cppcheck` 仅 native 镜像（`Dockerfile.native:8`）；**`phpstan` 在仓库所有 Dockerfile 中均未安装**，`runner.py:155-158` 会在运行时探测并 skip；native 镜像还装了 `flawfinder` 但 runner 未使用。
> - 沙箱镜像由语言路由选择（`sandbox/router.py:25-34`），standard 档并不总是 `sandbox-base`。`semgrep --jobs=1` 实际位于 `sast/runner.py:96`（不是 94）。

**运行时/基础设施**

| 组件 | 版本 | 用途 |
|---|---|---|
| litellm | 1.80.10 | 20+ LLM provider 网关（另有自研 baidu/doubao/minimax adapter 并存） |
| docker-py | 7.1.0 | PersistentSandbox（`network=none` + seccomp + pids/memory 限额，1G/2CPU/256pids） |
| FastAPI + SQLAlchemy/alembic | — | 任务/事件/发现持久化，SSE 回放 |

> **核对注（运行时）**：`litellm==1.80.10`（`requirements.txt:137`）、`docker==7.1.0`（`requirements.txt:70`）属实；自研 adapters 存在（`services/llm/adapters/baidu_adapter.py`、`doubao_adapter.py`、`minimax_adapter.py`）。沙箱实际配置为 `network_mode="none"`、`cap_drop=["ALL"]`、`no-new-privileges`、`mem_limit=1g`、`cpu_limit=2.0`、`pids_limit=256`、可选只读 rootfs（`sandbox/models.py:31-35`、`sandbox/manager.py:210-231`）；**“seccomp”是 Docker 默认 profile，代码未显式配置自定义 seccomp**。

**关键空白：standard 模式 `create_taint_backend()` 返回 `None` —— 没有任何跨文件数据流引擎**，污点推理完全靠 LLM 逐跳 + HardGate 静态校验。

> **核对：✅ 属实**（`intelligence/backends/base.py:208-216`；测试 `tests/audit_engine/test_layer_b_backends.py:202`）。

## 二、逐项评估

### ✅ 保留（当前已是该场景最优或接近最优）

**1. Tree-sitter + language-pack —— 保留**
业界事实标准（Semgrep、ast-grep、GitHub 代码导航同栈）。替代品评估：stack-graphs（GitHub 出品，已归档弃用）✗；Babel 仅 JS ✗；自研 parser 不现实 ✗。**结论：无可替代。** 但有一个大性能问题：`indexer.build()` 是**单线程顺序 parse**（`_baseline` 里 `prepare_in_thread` 只包了一个线程）——大仓库索引可多进程并行（`ProcessPoolExecutor` 按 file 分片），这是全栈里**性价比最高的提速点**，不改组件只改执行方式。

> **评审：✅ 保留结论正确；⚠️ “性价比最高提速点 / 3–6×”被高估，建议先 profile 再定优先级。**
> - 事实核对：`_baseline()` 确实只把整个 `_build_index` 包进一个 `prepare_in_thread` 工作线程（`agents/orchestrator.py:431-439`、`utils/async_utils.py:5-18`），`build()` 逐文件 `extract()` 并在单事务内写入（`intelligence/indexer.py:256-293`）。
> - 本地实测（5,000 个生成文件，6 语言混合，单机）：`CodeIndex.build()` 总计 **6.05s**，其中纯 `SourceExtractor.extract()` **3.69s（≈61%）**，其余 **2.36s** 是 `_resolve_imports_and_calls()` 与逐行 SQLite 更新串行段（`indexer.py:362-396`）。按 2–4 核理想并行，整体上限约 **1.4–1.9×**；3–6× 只在 parse 占比 ≥90% 且有足够核数时可能成立。真实仓库单文件更大时 parse 占比会升高，但仍应以真实仓库 profile 为准。
> - 工程约束：多进程需 worker 内自建 parser、`ExtractedFile` 分片回传、主线程单事务入库（SQLite 单写者），并管理任务级进程池的启动/取消/内存/清理；实际收益若只有 1.x 倍可能不抵复杂度。另 `_resolve_imports_and_calls()` 也可能成为大仓库主耗时，应先分别计时。

**2. SQLite（含 FTS5）—— 保留**
每任务独立 sqlite 文件、零运维、与 worktree 生命周期天然对齐，这个选型正确。替代评估：外部 Postgres ✗（部署负担、任务隔离差）、DuckDB ✗（分析型，点查不优）。**一个明确可改进点**：`porter unicode61` 分词对 `snake_case`/`camelCase` 代码符号检索很弱（`code_search(mode="fts")` 命中率受损，直接影响 Hunter 找符号的效率）——换 **`tokenize='trigram'`**（支持子串匹配）或 `unicode61 tokenchars='_-'` 可显著提升符号搜索质量，改动仅一行建表语句。

> **评审：✅ 保留 SQLite/FTS5 正确；❌ trigram 建议不成立（论据、效果、改动量均与实情不符），不建议实施。**
> - 事实核对：`symbol_fts` 确实使用 `tokenize='porter unicode61'`（`intelligence/indexer.py:108-111`）；但写入前 `_index_words()` 已把 camelCase 拆词并同时保留原名（`indexer.py:131-133, 345-346`），`unicode61` 默认也会把 `_` 作为 token 分隔符。`fts_search` 对查询按 `[^\W_]+` 分词并以 `"term"*` 前缀 OR 检索（`indexer.py:631-651`）。
> - 本地 SQLite 3.43.2 实测：现 unicode61 下 `"user"*` 已能同时命中 `getUserById` 与 `get_user_by_id`；换 trigram 后 `"id"`（<3 字符）返回空（现有 `fts_search` 支持 `id`/`db` 等短词），而 `"getUserById"` 仍无法匹配 `get_user_by_id`（下划线不是连续子串）。即 trigram 只改善同风格内的子串命中，**解决不了**方案声称的 snake_case/camelCase 跨风格问题；它还会明显膨胀索引、拖慢 build，并且必须改写查询表达式（不能假设前缀 `*` 语义不变），**不是“一行建表语句”**。
> - 若目标是提升符号搜索：应做 token 归一化（索引与查询同时生成去下划线/统一小写的复合键，或补充跨风格别名）并先统计真实 Hunter 查询的未命中样本与 `fts_search` 单测，再评估收益；`unicode61 tokenchars='_-'` 会让下划线不再分隔、可能更差（`get_user_by_id` 变成一个长 token，反而无法用 `user` 匹配），同样需先测。

**3. Docker 沙箱方案 —— 保留**
`network=none` + seccomp + 资源限额是对的做法，且 semgrep 必须用本地规则集（`/opt/rules/semgrep`）正是因为沙箱无网络——**这个设计是配套正确的**。替代评估：nsjail/bubblewrap（配置复杂、macOS 开发环境差）✗；gVisor（更强隔离但更慢，标准场景不需要）✗。

> **评审：✅ 保留正确。** 补充核实：隔离项还包括 `cap_drop=["ALL"]`、`no-new-privileges:true`、只读项目挂载（或只读 `/workspace` chmod 0555）、tmpfs `/work` `/tmp`、可选 `read_only_root`（`sandbox/manager.py:205-231`）；seccomp 依赖 Docker 默认 profile，非显式配置。semgrep 离线规则集配套设计属实（`Dockerfile.base:75-95`、`sast/runner.py:136-147`）。在 macOS Docker Desktop 下确实只有容器方案现实。

**4. ast-grep —— 保留**
自定义规则场景比 semgrep 快一个量级，YAML 规则语法同生态，是 custom rule 的正确选择。

> **评审：✅ 保留正确；小事实修正。** ast-grep 确实用于结构搜索与 custom rules（`intelligence/search.py:252`、`sast/custom_rules.py:95`）。但“YAML 规则语法同生态”不准确：ast-grep rule YAML 与 semgrep YAML schema 互不兼容，代码里是两套引擎分别校验与执行（`custom_rules.py:28-76`）；“快一个量级”是经验判断，仓库内无基准数据。

**5. HardGate（自研）—— 保留，无替代品**
这是本项目区别于竞品的核心资产，词法级校验配合 0% FPR 的基准成绩，不动它。

> **评审：✅ 保留正确；表述微调。** `HardGateValidator` 存在并接入 orchestrator/tools（`blackboard/hard_gate.py:167`、`agents/orchestrator.py:165`）；`README_CN.md:183` 确证评测 FPR 0.0%（OWASP BenchmarkJava v1.2，274 例），但这是整条流水线+脚本化评测的成绩，不能单独归因于 HardGate，建议表述为“基准 0% FPR 中的关键校验环节”。

### 🔧 升级（组件对，版本落后）

**6. gitleaks 8.18.2 → 8.2x**：两年前的版本，检出规则库差异明显，镜像里换二进制 + 更新 sha256 即可，零代码改动。
> **评审：✅ 合理（值得做，版本号应更新）。** 8.18.2 确为 2023-11 旧版（`Dockerfile.base:66`）；最新已到 **v8.30.1（2026-03-21）**，建议直接评估 8.30.x 而非“8.2x”。需同步更新 amd64/arm64 两个 sha256（`Dockerfile.base:56-67`），并回归 CLI（`detect --no-git --redact --source`）与 JSON 字段（`normalizer.py:159-173` 读取 `RuleID/File/StartLine/EndLine/Description`）。“零代码改动”大概率成立，但需镜像构建+集成测试确认，别只靠替换二进制。

**7. osv-scanner 1.6.2 → 2.x**：v2 lockfile 解析覆盖更全、输出格式升级（`normalizer.py` 需同步适配 SARIF 变化）。
> **评审：⚠️ 部分合理（方向对，工作量和前提被低估）。**
> - v2.0.0（2025-03-17）是 breaking release：`--experimental-offline` → `--offline`、`--skip-git` 移除（默认跳过 git root）、实验 flags 机制整体移除。`sast/runner.py:188-216` 的完整命令（含 `--experimental-offline`、`--skip-git`）、exit code 处理、pnpm 回退分支都需要改，不只是输出适配。
> - “适配 SARIF 变化”写错：osv-scanner 用 `--format json`，由 `normalize_osv` 解析（`normalizer.py:176-200`）；`normalize_sarif` 是 CodeQL 等 SARIF 报告使用（`normalizer.py:275-329`）。
> - 更关键的现状缺口：镜像未打包 OSV 离线 DB，runner 也未传本地 DB 路径（`Dockerfile.base` 无 DB 内容，`runner.py:188-199` 无 db-path 参数），无网沙箱下会命中 `Offline OSV vulnerability database unavailable` 被 skip（`runner.py:212-216`）。不先解决离线 DB 的 provisioning/挂载，换 v2 二进制几乎没有实际收益。
> - 建议：先补离线 DB 注入与 v1→v2 runner/normalizer 适配并集成回归，再谈升级；优先级维持 P1 或推迟。

**8. semgrep `--jobs=1` → `--jobs=2`（容器 cpu_limit=2.0）**：`sast/runner.py:94` 一行改动。单线程是 baseline 阶段大仓库慢的直接原因之一。
> **评审：✅ 合理（小改低风险），但需与扫描并发度一起调。** 实际行号为 `sast/runner.py:96`。`BaselineSastRunner` 用 `asyncio.Semaphore(2)` 并发跑 8 个工具（`runner.py:120-121, 270-294`），容器 `cpu_limit=2.0`（`sandbox/models.py:33`），semgrep 若 `--jobs=2` 与另一工具并行会 CPU 超卖；建议 semgrep 运行时独占 slot 或降低同轮并发，并以真实仓库验证 120s 的 `SCAN_TIMEOUT` 余量。是否是“直接原因之一”需先区分 index build 与 sandbox scan 的耗时占比。

**9. LSPBridge timeout 8s 对 jdtls 太短**：JVM 语言服务器冷启动常 >10s，`COMMANDS` 里应按语言差异化 timeout（pyright 8s、jdtls 25s、clangd 15s）。这是实际会触发的缺陷，不只是优化。
> **评审：✅ 合理（真实缺陷，属正确性修复，建议优先级高于多数性能项）。**
> - 已核实：`_Session.start()` 在同一 `timeout=8` 内完成进程启动与 `initialize` 握手（`intelligence/lsp_bridge.py:140-156, 250-256`），orchestrator 构造时未覆盖 timeout（`agents/orchestrator.py:466`，默认值在 `lsp_bridge.py:255`）。jdtls 装在 jvm-go 镜像（`Dockerfile.jvm-go:6-51`），冷启动超时会被捕获（`TimeoutError` 是 `OSError` 子类）并设 `session.failed=True`，**整个任务期间该 session 不再重试**（`lsp_bridge.py:385-392`），退化为索引导航。
> - 建议拆分为 startup timeout 与单次 request timeout（jdtls 20–30s、clangd 15s，其余保持 8s），并允许首次失败后重试一次；不要简单全局调大 8s（会拖慢普通请求的失败判定）。影响是导航质量下降而非审计中断，故定为“真实缺陷”成立。

### ⚠️ 评估后不建议替换的

**10. litellm —— 保留，但锁版本 + 供应链审计**
litellm 是重依赖（拖 aiohttp/httpx/openai 一串），且历史上多次爆供应链问题和 breaking change。但它同时承担 20+ provider 路由，而你已有自研 baidu/doubao/minimax adapter 与其并存——说明“全自研薄适配层”路线你已试过、成本高。**替换成 openai+anthropic 官方 SDK 双适配**的代价是每加一家 provider 写一个 adapter，20 家不现实。结论：保留 litellm，版本 pin 死，升级时跑回归。如果想降低风险，可把 litellm 限定为“非 OpenAI/Anthropic 兜底路径”，两大主流走直连 adapter（性能也略有收益）。
> **评审：✅ “保留 litellm”结论合理；⚠️ 供应链/直连化论据部分不成立。**
> - 核实：`litellm==1.80.10`（`requirements.txt:137`），自研 `baidu/doubao/minimax` adapters 存在（`services/llm/adapters/`）；pin + 升级回归合理。
> - 但只要 litellm 仍在默认依赖与 import 路径中作为兜底被加载，“主流直连”并不会实质降低供应链/依赖面风险，只能带来少量延迟收益，并新增两套 adapter 的语义与回归成本。若要真正降风险，需要把 litellm 改 lazy-import 并移出默认安装路径或完全移除，那是更大工程。直连化维持 P2 可选，不应作为“降低供应链风险”的承诺。

**11. bandit —— 保留但可降权**
semgrep 的 python security 规则集（镜像里已拷贝）覆盖了 bandit 大部分检出，bandit 快、成本低、作为 Python 专用补充不亏。JavaScript/TypeScript **没有**专用扫描器（只有 semgrep 通用规则）——可以加 njsscan/eslint-plugin-security，但我评估**不值得**：新增组件的维护成本 > 边际检出（Hunter agent 会兜住 semgrep 规则没覆盖的场景），维持现状即可。
> **评审：✅ 结论合理。** base 镜像装 bandit（`Dockerfile.base:31`），semgrep python security 规则已本地化（`Dockerfile.base:82-87`），bandit 按语言自动跳过（`runner.py:150-152`），JS/TS 不新增 njsscan/eslint 是合理取舍。“可降权”目前无具体动作项，建议删去以免误导。

## 三、真正值得“替换/新增”的一处：数据流引擎

standard 模式最大的问题不是哪个组件选错了，而是**根本没有跨文件污点/数据流组件**。替代方案逐一评估：

| 方案 | 结论 |
|---|---|
| Joern（deep_joern 已有） | ✗ 需 JVM + CPG 构建数分钟 + 重镜像，违背 standard 开箱即用定位 |
| CodeQL | ✗ license 禁止商用 SaaS 场景，且需 CLI + 数据库构建 |
| Semgrep 跨文件 taint | ✗ OSS 版不支持（Pro-only 功能） |
| PySa（Meta） | ✗ 仅 Python、构建链重 |
| **自研进程内轻量 taint** | ✅ **推荐**：复用已有的 `call_edges` 表 + tree-sitter AST，做 2–3 跳 source→sink reachability（Architect 已在记录 `taint_spec` sources/sinks/sanitizers，输入是现成的），命中的路径直接以 P1 signal 形式灌入 blackboard。零新增依赖、零镜像变化、补齐的恰是纯 LLM 逐跳追踪最容易断链的长链路漏洞（IDOR/SSRF/path traversal） |

> **评审：⚠️ 部分合理（方向有意义，但“✅ 推荐 + P0”不成立；应降为“先原型评测”的实验项）。**
> - **事实正确的部分**：standard 的 `create_taint_backend()` 返回 `None`（`backends/base.py:208-216`）；Architect 被要求提交 `taint_spec`（`agents/prompts.py:8`），`ArchitecturePlan.taint_spec` 为必填（`tools/submissions.py:24`）；`_architect()` 在 `slicer.plan()` 之前已有 deep 专属的 `run_taint_analysis` 接入点（`agents/orchestrator.py:939-956`），标准档若要接入，位置天然存在；`CustomTaintSpec`→`ProjectTaintSpec` 校验也已存在（`blackboard/models.py:37-41`、`backends/base.py:110-118`）。零新增依赖/零镜像变化属实。
> - **但这不是 taint/dataflow，而是符号级调用图可达性**：`call_edges` 只有调用者/被调者符号与行号，没有参数、字段、变量级传播（`indexer.py:99-107`）；调用解析为启发式，歧义时保持 unresolved（`_resolution.py:208-268`）。2–3 跳可达会把大量无关调用链纳入候选；sanitizer 只能按“路径是否经过 sanitizer 符号”粗判。作为“P1 signal”直接灌入会抬高切片噪声与 Hunter/Verifier token 成本，应限流、聚类并标为 `info/medium` 提示，由 LLM 复核后才能成为 finding。
> - **“输入是现成的”偏乐观**：`taint_spec` 是 LLM 自由产出的 `list[dict]`，仓库内没有覆盖率约束，可能为空、名称不规范或只覆盖少数入口；deep 分支校验失败也仅 warn 降级（`orchestrator.py:940-948`）。实施前必须先量测 Architect 的填充率与解析成功率。
> - **概念夸大**：IDOR 属于授权逻辑，path traversal 需要污点/规范化语义，调用可达性对两者的召回有限；更贴切的卖点是 SSRF、SQLi、命令注入等典型 source→sink 链路。
> - **与既有结论冲突**：`docmennt/分析引擎standard方案.md` 第二节已把“零镜像轻量调用可达性信号”列为“后续待评估（先原型评测误报代价，按 P1 提示信号评估）”。本方案没有新数据就把优先级升为 P0，建议改回“先原型抽检（source/sink 双端命中、sanitizer 阻断、人工误报率）后再决定是否默认启用”。

## 四、替换路线图（按收益/成本排序）

> **评审调整后的优先级表**（原排序把两项未验证的改动放 P0，且 FTS trigram 不成立）：

| 调整后优先级 | 动作 | 类型 | 预期收益（核实后） | 评审核对 |
|---|---|---|---|---|
| P0（原 P0） | semgrep `--jobs=2` | 一行改 + 并发度配合 | baseline 提速 | ✅ 合理；与 `Semaphore(2)` 叠加会 CPU 超卖，需同步调整并基准验证 |
| P0（原 P1） | LSP timeout 按语言差异化 | 小改 | 修复 jdtls 冷启动假失败、整任务 session 失效 | ✅ 合理，正确性修复，优先级上调 |
| P1（原 P0） | indexer 多进程并行 parse | 改执行方式 | 实测 5k 文件 parse 占 ~61%，理想 2–4 核整体约 1.4–1.9×（非 3–6×） | ⚠️ 先真实仓库 profile 再决定；进程池/内存/取消复杂度需评估 |
| 已撤回 | 自研轻量 taint reachability | 原型已删除 | 用户决定不再推进；未接入默认链路 | ❌ 已撤回，不再实施 |
| ❌ 不做（原 P1） | FTS5 `trigram` tokenizer | 改 schema + 查询 | 对 snake/camel 跨风格无效，破坏 <3 字符查询，索引膨胀 | ❌ 技术论据不成立；若要改应为 token 归一化并补测试 |
| P1（拆分） | gitleaks 升 8.30.x；osv 先补离线 DB 再升 v2 | 换二进制；osv 需 runner/normalizer 适配 | gitleaks 检出率提升、基本零代码；osv 当前离线 DB 缺口使升级无收益 | ✅ gitleaks 合理；⚠️ osv 不是“零代码风险”，需 v2 breaking CLI 适配 + DB 挂载 |
| P2（可选） | litellm 主流 provider 直连化 | 中改 | 流式延迟略降；不 lazy-import/移除则供应链风险收益有限 | ⚠️ 收益被高估，保留为可选 |
| 不做 | 更换 tree-sitter / SQLite / Docker / ast-grep / bandit | — | 无收益 | ✅ 同意 |

**总评：standard 栈的选型基本都是对的**（tree-sitter、SQLite、本地规则集 semgrep、Docker 隔离、ast-grep、HardGate 都没有更优替代），不存在“选错组件需要换”的情况；真正的问题集中在**三处执行参数**（单线程索引、semgrep jobs=1、LSP 一刀切 timeout）和**一处组件缺口**（没有数据流引擎）。taint reachability 原型已按用户决定撤回；后续优先修执行参数与索引瓶颈，别去动那些本来就选对了的组件。

> **评审最终结论：⚠️ 整体部分合理，但需修正后再执行。**
> - **成立**：组件保留项 1/3/4/5 与 litellm 保留、bandit 取舍、gitleaks 升级、semgrep jobs=2、LSP timeout 修复均有代码依据，方向正确。
> - **不成立/需重做**：FTS5 trigram（对 snake/camel 无效、短词回归、非一行改动）；osv v2“换二进制零代码”（breaking CLI + 离线 DB 未 provisioning）；indexer 并行 3–6×（实测 parse 占比约 61%，整体上限约 1.4–1.9×）；taint 直接 P0（实为调用可达性启发式，输入依赖 LLM 自由输出，与上一版“先原型评测”结论冲突）。
> - **事实错误需更正**：ripgrep 在沙箱而非宿主；`phpstan` 未在任何镜像安装；规则语言数 14 而非 13；`--jobs=1` 在 `runner.py:96` 非 94；seccomp 为 Docker 默认 profile；osv 输出是 JSON 非 SARIF；ast-grep 与 semgrep 规则 YAML 不通用。
> - **建议执行顺序**：LSP 分语言 timeout（正确性）→ semgrep jobs 配合并发调整 → gitleaks 升 8.30.x → 真实仓库 profile 后再定 indexer 并行 → osv 先接离线 DB 再做 v2 适配 → litellm 直连维持可选；taint reachability 原型已撤回，不再实施。

## 五、实施记录（2026-12-25）

### 已实施

1. **LSPBridge 按语言拆分 startup / request timeout**（`backend/app/services/audit_engine/intelligence/lsp_bridge.py`）
   - 新增 `DEFAULT_TIMEOUT=8`、`LANGUAGE_TIMEOUTS`：`java=(25, 8)`、`c/cpp=(15, 8)`，其余语言保持 `(8, 8)`；`_Session` 将 `initialize` 握手纳入 startup timeout，常规请求共用 request timeout；
   - 显式传入 `timeout=` 时仍同时覆盖 startup 与 request（兼容现有测试与调用方）。
   - 测试：新增 `test_lsp_language_timeouts_use_cold_start_budget`、`test_lsp_initialize_uses_startup_timeout_not_request_timeout`。

2. **semgrep `--jobs=2` 与 CPU 槽位并发控制**（`backend/app/services/audit_engine/sast/runner.py`）
   - `run_semgrep` 使用 `--jobs=2`；
   - `BaselineSastRunner` 采用 2 个 CPU slot 的加权并发：semgrep 占用 2 个 slot 独占运行，其余扫描器各占 1 个 slot 两两并行，避免与 2 CPU 容器限制叠加超卖。
   - 测试：并发用例断言 `--jobs=2`、semgrep 不与其它扫描器重叠、峰值并发仍为 2。

3. **gitleaks 升级到 v8.30.1**（`docker/sandbox/Dockerfile.base`、`docker/sandbox/Dockerfile`）
   - 更新双架构下载地址与 sha256（amd64 `551f6fc8…`、arm64 `e4a487ee…`，取自 v8.30.1 release asset digest）；legacy Dockerfile 同时补充 `sha256sum -c` 校验；
   - `runner.py` 保持 `gitleaks detect --no-git --source /workspace` 命令：v8.30.1 仍保留该命令（已标记 deprecated、hidden，但功能与 JSON 字段兼容），保证旧镜像未重建时集成测试也通过；后续可再迁移到 `gitleaks dir`。
   - 备注：本地 Docker 守护进程直连 registry 超时，已通过本机代理预拉基础镜像并 `docker load` + 本地 wheelhouse 完成镜像重建与集成验证（见第 6 项与验证结果）。

4. **Resolver 候选查询改为内存索引**（`backend/app/services/audit_engine/intelligence/_resolution.py`）
   - 真实仓库 profile（DeepAudit 自身，642 文件 / 531 解析 / 8 语言 / 4,736 符号 / 约 4.1 万 call_edges）发现原实现瓶颈不是 parse：`_resolve_imports_and_calls()` 占 build 约 55–60%（约 15.3–15.9s），每次调用大量重复 SQL 查询（约 45 万次 `_candidates`、139 万次 `sqlite3.execute`）。
   - 实现：`Resolver.__init__` 一次性从 `symbols` / `files` / `imports` 构建内存索引（按 family+name、default、directory/package/stem、反向 import 关系），`_candidates` / `_import_candidates` 改为 Python 过滤与分层排序，保持原有候选优先级（非声明 function/method/route → class/struct → 声明 function/method）与上限 2 条语义。
   - 效果：同一索引库隔离测量 resolver 由 15.28/15.86s 降至 2.86/3.28s（约 5×）；完整 build 测得 11.18s（extract 6.41s、store 1.75s、resolve 2.12s、其余 0.89s，maxrss 约 59MB），原先约 26–31s；原型与旧实现在同版本仓库上产出的 `imports`（6,615 行）与 `call_edges`（41,112 行）逐行一致（diff 0）。

5. **索引并行提取 `extract()`**（`backend/app/services/audit_engine/intelligence/indexer.py`）
   - 优化 resolver 后 `SourceExtractor.extract()` 成为第一瓶颈（6.41s / 11.18s ≈ 57%）。
   - 原型：4 线程受 GIL 限制无收益（7.52s）；4 进程分片（`spawn`）把 extract 从 6.86s 降至 2.79s（约 2.46×），2 进程 3.94s（1.74×）；输出与串行逐项相等。
   - 实现：仅对代码文件按 16 文件分片提交 `ProcessPoolExecutor`（`spawn` 上下文避免线程中 fork 风险），主线程按序消费 future 并单事务写入（最多保留 `2×workers` 个 pending chunk 控制内存）；对未解析文本文件保持原有插入语义；保留 `workers` 可选参数用于测试/显式覆盖；自动并行需同时满足：≥128 个代码文件、源码总量 ≥1MB、且 `__main__` 文件可被 spawn 导入，否则串行，避免 1500/5000 个极小文件场景被进程启动开销拖慢。
   - 效果：DeepAudit build 11.34s → 6.33s（1.79×）；从 `asyncio.to_thread` 工作线程调用已验证可正常 spawn 并完成；新增 `test_parallel_extraction_matches_sequential` 校验串/并行所有核心表逐行一致。

6. **Node 升级到 24 LTS**（`docker/sandbox/Dockerfile.base`、`docker/sandbox/Dockerfile`）
   - `Dockerfile.base` 由 `node:20.20.2-bookworm-slim` 升级到 `node:24.24.0-bookworm-slim`（2026-12-07 发布的 Node 24 LTS 最新补丁），legacy Dockerfile 同步改为 Node `v24.24.0` 下载；
   - Node 20 已于 2026-04-30 停止维护；`typescript-language-server@5.3.0` 要求 `node >= 20`，`basedpyright 1.40.2` 依赖的 nodejs wheel 为 Node 24.19.0，升级到 24.24.0 后回归正常；
   - 本地构建说明：Docker Desktop 守护进程 registry 拉取链路当时不可用（内置代理超时），通过本机代理（`127.0.0.1:7890`）用 `crane` 预拉 `node:24.24.0-bookworm-slim` / `python:3.12-slim-bookworm` / `alpine:3.23` / `docker/dockerfile:1` 并 `docker load`，Python 依赖用本地 wheelhouse 注入构建参数完成构建；仓库 Dockerfile 未保留本地构建专用改动。

7. **Opengrep v2.2.0 可选 SAST 引擎接入**
   - A/B 实测（同镜像/规则/1GiB·2CPU/`--jobs=2`）：golden_v1 结果 6/6 一致；`backend/app` 26/26 一致且快约 10%、RSS 低约 39%；`frontend/src` 共同 9 条一致、Opengrep 额外 2 条且无 Semgrep CE 的 TypeScript PartialParsing（`import()` 类型语法），快约 31%、RSS 低约 37%；跨文件 taint demo 中 Semgrep CE 0 命中、Opengrep `--enable-interfile` 命中 1 条。另发现 Semgrep CE JSON `extra.lines` 为 `"requires login"`，Opengrep 返回真实代码片段。
   - 镜像：`Dockerfile.base` 与 legacy Dockerfile 增加 `opengrep_linux_{x86,aarch64}` v2.2.0 下载与 sha256 校验（amd64 `c5c4eaa1…`、arm64 `135a399a…`）；`build.sh` 检查 `opengrep --version`，镜像离线自检加入 `opengrep --version`。
   - 配置：`Settings` 新增 `SAST_ENGINE: Literal["semgrep","opengrep"] = "opengrep"` 与 `SAST_INTERFILE: bool = True`（默认启用 Opengrep 与跨文件 taint，旧镜像缺少二进制时自动回退 semgrep；如需回退可显式设置 `SAST_ENGINE=semgrep` 或 `SAST_INTERFILE=false`）；`orchestrator._baseline_scans` 透传配置。
   - Runner：`run_sast(..., engine=, interfile=)`；semgrep 保持 `--experimental`/`--metrics=off` 与回退逻辑；opengrep 使用 `opengrep scan`，支持 `--enable-interfile`，不传 `--metrics=off`；`BaselineSastRunner` 在 opengrep 二进制缺失时记录 `tools_skipped["opengrep"]` 并自动回退 semgrep；信号 `tool_name` 区分 `semgrep`/`opengrep`；修复 TypeScript 仓库同时加载共享 `javascript/` 规则目录。
   - Normalizer/前端：新增 `normalize_opengrep`（`normalize_report("opengrep", ...)`）；工作台信号筛选项加入 `opengrep`。
   - 测试：新增 `test_opengrep_engine_flags_and_normalization`、`test_opengrep_missing_falls_back_to_semgrep`、`test_sast_flag_matrix`、`test_typescript_repo_loads_shared_javascript_rules`、`test_docker_opengrep_offline_baseline`。

8. **OSV-Scanner 升级到 v2.8.1 + 离线漏洞数据库**
   - 镜像：`Dockerfile.base` / legacy Dockerfile 升级到 `osv-scanner_linux_{amd64,arm64}` v2.8.1 并校验 sha256（amd64 `57f5f728…`、arm64 `883a9bd1…`）；
   - 离线 DB：新增 `osv-db` 构建阶段，从 `osv-vulnerabilities.storage.googleapis.com` 下载 `PyPI npm Go Maven crates.io RubyGems Packagist NuGet` 的 `all.zip` 到 `/opt/osv-db/osv-scalibr/<ecosystem>/all.zip`，并通过 `ENV OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY=/opt/osv-db` 注入；支持 `--build-arg OSV_DB_ECOSYSTEMS="..."` 裁剪；legacy Dockerfile 同步下载；
   - Runner：命令改为 `osv-scanner scan source --offline --format json --lockfile ...`（移除 `--experimental-offline`/`--skip-git`），锁文件识别新增 `uv.lock`/`bun.lock`；无离线 DB 时仍保留跳过提示；`normalize_osv` 兼容 `database_specific: null`；
   - 验证：`osv-db` 阶段用 Dockerfile 实际构建（NuGet 子集）通过且 zip 校验正常；真实沙箱测试 `requests==2.31.0` 离线命中多条 OSV 漏洞信号。

9. **Flawfinder 接入与多语言 profile 覆盖、大仓库扫描加固**
   - Flawfinder：`Dockerfile.base` 基础镜像安装 `cppcheck` 与 `flawfinder`（所有 profile 可用，避免 Java+C++ 等混合仓库选到 jvm-go 后丢失 C/C++ 扫描）；`runner.py` 新增 `flawfinder --sarif --minlevel=1 --quiet /workspace` 并复用 SARIF 归一化，信号 `tool_name="flawfinder"`；`normalizer.py` 新增 `normalize_flawfinder`；`Dockerfile.native` 移除重复 apt 包（保留 clangd/rust-analyzer）。
   - 大仓库扫描加固：`REPORT_BYTES` 16MB → 64MB；`SAST_TIMEOUT` 按工作区文件数自适应（120s 起、每 20 文件 +1s、上限 300s）；多语言 SAST 整体超时后按语言配置逐项重跑并合并结果，避免单个语言超时丢弃其它语言检出；按语言单跑超时时合并错误并保留其余结果。
   - 可观测性：`BaselineScanReport` 新增 `workspace_files`、`languages`、`tool_stats`（每工具 duration_ms / signals / errors / skipped），`orchestrator` 写入 `repo_stats.baseline_sast`；便于发现规则解析失败/未扫描盲区。
   - 测试：新增 Flawfinder SARIF 归一化/runner 测试、超时拆分保留部分结果测试、Docker `cpp_parser_overflow` flawfinder+cppcheck 集成测试；`test_optional_tools_offline_database_fallback_and_concurrency` 同步覆盖 flawfinder 探测与统计。

### 已撤回

- **standard 轻量 taint reachability 原型**：按用户决定不再推进；相关评估脚本、spec、`taint_reachability.py` 模块与测试已删除，未接入默认链路。

### 暂缓 / 待评测（未改代码）

- **FTS5 trigram**：按评审结论不实施（对 snake/camel 跨风格无效且破坏短词查询）；如需提升符号搜索应改做 token 归一化。
- **litellm 主流直连化**：维持 P2 可选。

### 验证结果

- `backend/tests/audit_engine`：**412 passed**（含 LSP timeout、并行提取等价性、Opengrep、OSV v2 离线 DB、Flawfinder 与超时拆分测试）
- Ruff 检查修改文件：**All checks passed**；前端 `tsc --noEmit` 通过
- 真实仓库索引基准（DeepAudit）：build **11.18s**（优化前约 26–31s）；resolver 独立测量约 **5×** 提速，输出集一致；并行提取后 **6.33s**（1.79×），串/并行输出表逐行一致
- 新镜像内容核验：`node v24.24.0`、`gitleaks 8.30.1`、`semgrep 1.187.0`、`opengrep 2.2.0`、`osv-scanner 2.8.1`、`ast-grep 0.51.3`、`cppcheck 2.10`、`flawfinder 2.0.19`、`typescript-language-server 5.3.0`、`basedpyright 1.40.2`、`python 3.12.16`
- 离线 DB 核验：`/opt/osv-db/osv-scalibr` 包含 8 个生态 `all.zip`（约 311MB）；`osv-db` Dockerfile 阶段实际构建（NuGet 子集）通过
- Docker 集成测试：`tests/audit_engine/test_search_lsp_sast.py` + `tests/audit_engine/test_sandbox.py` **71 collected / 全量 `tests/audit_engine` 412 passed**（新增 Opengrep baseline、OSV v2 离线 DB、Flawfinder/Cppcheck C++ baseline 用例）
- 默认引擎：`SAST_ENGINE=opengrep`（可通过环境变量回退 `semgrep`），旧镜像缺 Opengrep 二进制时自动回退并记录 `tools_skipped`；`SAST_INTERFILE` 默认开启（设为 `false` 可关闭）。
- 备注：本机 Docker Desktop 守护进程直连 registry 仍无法通过其内置代理拉取镜像（需修复 Docker Desktop 网络后 `bash docker/sandbox/build.sh base` 才可独立复现）；现有 `deepaudit/sandbox-base:latest` 已用上述预加载方式重建，并叠加校验一致的 Opengrep 2.2.0、OSV-Scanner 2.8.1、离线 DB、cppcheck/flawfinder 完成验证。

## 六、P0 真实 LLM 端到端沙箱冒烟（2026-12-26）

环境：真实 `deepaudit/sandbox-base:latest` + `AuditPipelineConfig(audit_profile=standard, engine_mode=standard, max_concurrency=2)` + 真实 LLM（原生 tool calling）。

| 仓库 | 基线结果 | 流水线结果 | 用量/耗时 |
|---|---|---|---|
| `we45/Vulnerable-Flask-App`（19 文件） | 18 文件、`javascript/python`；opengrep 14 + bandit 6 + osv-scanner **161** 信号；17–24s，0 错误 | 300k 与 600k 两次均 `budget_exhausted`；600k 时完成 1/3 切片，产 1 条 high 候选 SQLi（`app/app.py:259`, CWE-89），未进入 critic/verifier | 595k tokens / 168s |
| `ryanmcmorrowsnyk/vulnerable-cpp-app`（5 文件） | `cpp`；cppcheck 8 + flawfinder 8 信号；2.2s，0 错误；opengrep 无 C++ 规则跳过 | **completed**（400k 预算）；1 条 high 确认 finding（`main.cpp:63`, CWE-78 Command Injection），architect/hunter/critic/verifier 全完成 | 260k tokens / 170s |
| `cokeBeer/go-sec-code`（35 文件） | `go/xml`；opengrep 9 + osv-scanner **114** + gitleaks 1 信号；5.1s，0 错误；jvm-go profile 回退 base，gosec 跳过 | `budget_exhausted`（500k）；13 切片完成 1，hunter 产出 2 条 high 候选 Command Injection（`controllers/cmdi.go:28/39`），未进入 critic/verifier | 498k tokens / 136s |

### 冒烟暴露的重点问题
1. **OSV 依赖信号膨胀**：小型仓库的旧依赖会产出 114–161 条 OSV 信号，形成 `variant_expansion` 超大切片（Flask 单切片 161 信号），大量消耗 hunter token 并导致预算提前耗尽。后续建议按 manifest 聚合/限流 OSV 信号（或作为依赖 report 单列、不进入主切片信号池）。
2. **标准档 token 预算偏紧**：18 文件 Flask 在 600k 预算下仍未跑完 3 个切片；C++ 无 OSV 信号时 260k 完成。需结合依赖信号去噪重新标定默认/任务预算。
3. **扩展 profile 镜像未构建**：本地仅 base 镜像，C++/Go 任务分别提示缺少 `native`/`jvm-go` 镜像；Go 的 gosec 和 C++/Go LSP 因此不可用（base 已兜底 cppcheck/flawfinder）。
4. **C++ SAST 规则缺口**：`semgrep-rules` 上游无 C++ 规则目录，C++ 任务 Opengrep 跳过，只能依赖 cppcheck/flawfinder + LLM。
5. **待协调**：当前工作区同时存在其他并行任务的未提交改动（config/orchestrator/system_settings 等共享文件），P0 提交需先与并行改动拆分。

## 七、OSV 信号聚合与标准档预算标定（2026-12-26）

### 实现
- **OSV 聚合/限流**（`sast/normalizer.py`）：按 `(manifest, package, version)` 聚合为一个信号（保留最高严重级/CWE/漏洞数/top IDs），每个 manifest 最多保留 12 条包信号 + 1 条 `osv-additional-packages` 汇总信号。
- **预算保留**（`agents/budget.py` / `agents/orchestrator.py`）：`AuditTokenBudget` 支持阶段软上限 `phase_cap`；standard/deep 档在 hunting 阶段保留 20%（下限 80k；quick 10%/25k）给 critic/verifier，hunting 触及子上限时停止新切片但继续评审已产出候选，不把整个任务标记为 permanently budget_limited；最终状态支持 `partial`。
- **预算指引**：前端 `tokenBudgetReferenceHint` 更新为 ≤50 文件 1M–2M、50–300 文件 2M–10M、300+ 文件 ≥10M，并说明标准/深度档约 20% 预留给评审。

### 同预算复跑对比（Flask 600k / C++ 400k / Go 500k）
| 仓库 | 处理前 | 处理后 |
|---|---|---|
| Flask | 信号 181（OSV 161）；600k `budget_exhausted`，1/3 切片完成，1 条候选 SQLi，未进入 critic | 信号 **33（OSV 13）**；600k `budget_exhausted` 但 1/3 切片完成，产出 1 条 high 候选 XXE（`P0-docx-xxe-001`）且 critic 已开始执行，用量 582k |
| C++ | completed；1 条 high 确认 finding；260k tokens | completed；1 条 critical 确认 finding；388k tokens（模型波动） |
| Go | 信号 124（OSV 114）；13 切片仅 1 完成，2 条候选；498k tokens | 信号 **20（OSV 10）**；10 切片，3 条 high 候选，2 个 critic 完成；492k tokens |

### 结论
- OSV 聚合效果稳定：Flask 信号降 82%、Go 降 84%，超大依赖切片消失（Flask 最大切片信号 161 → 13，Go 62 → 4~6），token 消耗更集中于代码漏洞。
- 预算保留让 reviewer 能在同一预算下启动并产出评审结论（Flask critic 开始、Go 2 个 critic 完成），但因单次预算偏紧仍未完成 verification；标定后建议小型标准档任务使用 **1M–2M tokens**，或在 UI 保持默认 0（不限）。
- 另需完善：`native`/`jvm-go` 扩展镜像未构建的问题仍在。

## 八、C/C++ 规则补齐（2026-12-26）

- 原因：上游 `semgrep/semgrep-rules` 无 `cpp` 规则目录，`c` 规则 `languages: [c]` 不会扫描 `.cpp`；实测 `opengrep` 加载 `c` 规则处理 C++ fixture 时 `scanned 0`。
- 方案：在 `Dockerfile.base` 的 `rules` 阶段按固定 commit `aa9026a6…` 拉取 MIT 许可的 `0xdea/semgrep-rules`，将 `rules/c/*.yaml`（规则 `languages` 已含 `c`、`cpp`）复制到 `/opt/rules/semgrep/cpp`；过滤两条噪声规则 `interesting-api-calls.yaml`、`high-entropy-assignment.yaml`，保留 47 条；许可证复制到 `/usr/local/share/doc/semgrep-rules/LICENSE-0xdea`；runner 已按语言自动加载 `cpp` 规则目录，无需改 Python 逻辑。
- 验证：
  - 在 `vulnerable-cpp-app` 上 Opengrep/Semgrep 均 0 解析错误；过滤后命中 9 条（`raptor-command-injection`、`raptor-format-string-bugs`、`raptor-write-into-stack-buffer`、`raptor-insecure-api-strcpy-strcat` 等）。
  - 新增 Docker 集成测试 `test_docker_cpp_opengrep_rules`（最小 C++ 样例命中 `raptor-*` 规则、真实源码 snippet，且过滤规则不出现）；`test_docker_flawfinder_and_cppcheck_baseline` 同步断言 `opengrep` 已执行、0 错误。
  - 发现跨工具去重会把 `raptor-command-injection` 与 Flawfinder 同位置 `FF1043` 合并（按 CWE-78 + 行区间），signals 中保留 `SOURCES_MARKER` 来源记录属预期行为。