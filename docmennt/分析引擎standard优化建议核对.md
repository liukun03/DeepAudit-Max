# 标准引擎 Token / 效率 / 挖洞能力优化建议核对

> **核对日期**：2026-12-28
> **核对对象**：`engine_mode=standard` 的多 Agent 审计引擎（`backend/app/services/audit_engine/`）
> **核对基线**：仓库 HEAD `1c796cf`（工作树干净）
> **核对方式**：只读代码审查 + 使用项目自带 `TokenEstimator`（`gpt-4` 分词器）对真实角色工具 Schema 与系统提示词估算 Token；所有文件行号均对应当前仓库。
> **说明**：Token 数值为估算值，不同模型分词器会有差异，但相对量级与占比可直接参考。

---

## 一、核对结论摘要

| 编号 | 建议 | 核对结论 | 优先级 | 主要依据 |
| :--- | :--- | :--- | :---: | :--- |
| T1 | 去掉每个 Agent 首次多余的 `read_digest` 回合 | **确认有效** | P0 | `prompts.py:16,62` 强制首调 `blackboard_ops(read_digest)`，而 Hunter/Critic 初始任务里已带 `blackboard_digest`（`orchestrator.py:1091,1186`） |
| T2 | 精简 signals / entry_points packet 与 `snippet` | **确认有效（需保留必要截断）** | P0 | `SastSignal` 全量序列化进 packet；semgrep/opengrep/bandit/gosec/SARIF 会填 `snippet`；超过 12,000 字符/240 行会 spill 为 artifact 迫使 Agent 额外读取 |
| T3 | 显式开启 `parallel_tool_calls` 并批量读 | **确认有效（依赖端点支持）** | P1 | 引擎从未传递 `parallel_tool_calls`（`gateway.py:139,153` 只透传 `tool_choice`）；`AgentRunner` 已支持一次返回多个只读调用并 `asyncio.gather` 并行执行 |
| T4 | 收紧上下文 spill / compact 阈值并压缩 assistant 历史 | **确认有效（修正阈值）** | P0 | 实际生效阈值为 12,000 字符 / 240 行（`orchestrator.py:681-683`、`artifacts.py:11-12`）；`compact` 仅压缩 `role=tool` 消息（`context.py:134`） |
| T5 | 裁剪历史中回传的 `reasoning_content` | **确认有效，但须按供应商语义实现** | P0 | `loop.py:393-394` 写入 assistant 消息；`tokenizer.py:212` 计入 prompt；`types.py:107` 与 `litellm_adapter.py:291-292` 随请求回传 |
| T6 | 精简工具 Schema（`blackboard_ops`、`submit_candidate_finding` 等） | **确认有效** | P0 | 实测每角色工具 Schema 约 1.7k–3.0k tokens/轮；`FindingInput` 暴露 30 字段但仅 14 字段被采用（`submissions.py:116-131,250`），裁剪后本工具 710→415 tokens |
| T7 | 修复 Prompt Cache 断点位置，使 system+tools 跨 Agent 复用 | **确认有效（Claude/Anthropic 路由）** | P1 | `prompt_cache.py:129-138` 仅把断点放在第一条 user 消息末尾；该消息含动态 digest/slice，不同 Agent 前缀不同，system 未单独缓存 |
| T8 | 对齐 `audit_profile` 默认值与任务入口（新发现） | **确认有效** | P0 | 前端创建弹窗不提交 `audit_profile`（`CreateTaskDialog.tsx:290`），API 默认 `AuditProfile.DEEP`（`agent_tasks.py:168,187`），使 UI 创建的 standard 任务按 deep 档使用 Hunter 50 轮上限（`orchestrator.py:221`） |
| T9 | 改阶段屏障为事件驱动流水线 | **确认有效（中等改造）** | P1 | `_phases` 严格串行（`orchestrator.py:1275-1293`）；variants 要等首批 Hunter 全部结束（`1138-1145`）；Critic 等全部 Hunter，Verifier 等全部 Critic |
| T10 | Critic 同文件批量复核；Verifier 分层批处理 | **确认有效（Verifier 需分级）** | P0/P1 | `_review` 固定 `size = 1`（`orchestrator.py:1155`）；同文件 Critic 串行（`1259-1271`）；Critic/Verifier 的提示词与提交工具本就支持多 `finding_ids` |
| T11 | 收紧迭代上限并增加确定性停止条件 | **确认有效（需先评测）** | P1 | 当前 Architect 30、Hunter 30/50、静态 Verifier 12/动态 40、Critic `max(30,15×n)`；仅靠重复调用检测与轮数上限收尾 |
| T12 | 降低检查点写入频率 | **确认有效** | P1 | 每个模型回合及**每个工具结果**都会触发 `_save()`（`loop.py:303,382,466,500`），每次序列化完整会话 `context.snapshot()` 并 `journal.flush()` |
| T13 | 调整 Baseline SAST 并发槽并缓存结果 | **确认有效（修正并发描述）** | P1/P2 | `CPU_SLOTS=2` 且 SAST 权重为 2（`runner.py:25-26,393`），SAST 运行期间独占两槽；默认已是 `opengrep` + `SAST_INTERFILE=True`（`config.py:210-212`）；`source_fingerprint` 已存在（`persistence.py:1444`）可用于缓存键 |
| T14 | 用确定性索引预置调用链 / outline / 入口信息 | **有条件有效（先评测）** | P2 | 索引已提供调用图、符号、入口、风险评分；但预置内容本身耗 Token，需用 A/B 验证轮次降幅大于输入增幅 |
| T15 | SAST 信号可达性过滤 / 安全模式预判 | **方向有效，须严格防漏报** | P2 | 可降低噪声与 Critic/Verifier 调用量，但任何确定性过滤都会引入 FN 风险，应作为可开关优化并以评测集验证 |
| T16 | 从已有 finding 自动扩展同类变体 | **确认有效** | P2 | 当前 `variant_expansion` 仅来自 Hunter 自己 `run_custom_rule` 的结果（`slicer.py:321-390`），可扩展到任意危险 sink/wrapper finding 的调用点 |
| T17 | 重新引入轻量 taint | **不建议直接做，需先评测** | P2 | Standard 无 `taint_backend`（`backends/base.py:208-216`），但默认 `opengrep` 已启用 `--enable-interfile`（`runner.py:132-136`、`config.py:212`）；应先用基准量化其贡献再决定是否加独立数据流引擎 |
| T18 | 跨任务缓存 SAST / Architect 计划 | **确认可行（需设计作用域）** | P2 | `workspace_fingerprint`/`source_fingerprint` 已实现；须按项目归属与权限隔离，并纳入引擎/规则版本变更失效 |
| T19 | 角色级模型路由与推理强度 | **模型路由已具备；按角色 reasoning_effort 尚未接入** | P1/P2 | 后端支持 `role_model_overrides`（`agent_tasks.py:169`、`orchestrator.py:151-162`），前端组件 `RoleModelOverrides.tsx` 存在但未被任务创建弹窗引用；`reasoning_effort` 仅来自 LLM profile 全局配置 |
| T20 | 按角色/轮次限制输出预留（`max_tokens`） | **确认有效（注意截断风险）** | P1 | 未指定 `max_tokens` 时，`output_token_limit` 对推理模型预留至少 32,768、DeepSeek 至少 8,192、其他 16,384（`types.py:64-73`），预算预留按此计算（`gateway.py:146-147`） |

---

## 二、核对依据与实测数据

### 2.1 每轮固定开销（每轮模型调用都会重复携带）

使用 `app.services.llm.tokenizer.TokenEstimator.count_tokens(..., "gpt-4")` 对当前真实 `to_openai_schema()` 等价的工具定义和 `agents/prompts.py` 系统提示词估算：

| 角色 | 工具 Schema (tokens) | 系统提示词 (tokens) | 固定成本/轮 (tokens) |
| :--- | ---: | ---: | ---: |
| Architect | 2,521 | 221 | 2,742 |
| Hunter | 3,035 | 666 | 3,701 |
| Critic | 1,742 | 348 | 2,090 |
| Verifier（sandbox） | 2,564 | 721 | 3,285 |

主要单项：

| 工具 | tokens（估算） | 备注 |
| :--- | ---: | :--- |
| `blackboard_ops` | 468（Architect）/ 590（Hunter）/ 约 144（Critic/Verifier） | 由 `*BlackboardArgs` union 模型生成（`tools/blackboard.py:68-117`） |
| `submit_candidate_finding` | 710 | 使用完整 `FindingInput`（30 字段）作为 Schema（`assignments.py:654-659`） |
| `submit_artifact` | 778（Architect）/ 323（Critic）/ 411（Verifier sandbox） | 角色专属 schema（`tools/submissions.py:_SCHEMAS`） |
| `complete_slice` | 219 | |
| `sandbox_exec` / `sandbox_http` | 656 / 379 | |
| `repo_map` / `code_search` / `read_code` / `symbol_nav` | 151 / 218 / 173 / 212 | |
| `ast_search` / `query_signals` / `run_custom_rule` / `read_artifact` | 131 / 170 / 241 / 220 | |

> 说明：`orchestrator.py:686` 通过 `assignment_tools` 把 Hunter 的 `submit_artifact` 替换为 `submit_candidate_finding` + `complete_slice`，上述角色合计已按实际替换后的工具集计算。

### 2.2 参考基准

- Java 基准（README.md:202）：35 slices、313 sub-agents、48.2M tokens（82.8% 缓存命中）、35m49s 活跃时间。
- `golden_v1` v2 基线（`backend/eval/baselines/v2_baseline.md`）：9 个 case 共 4,008,311 tokens、347,067 completion tokens、3,661,244 prompt tokens（2,934,889 cached）、平均 185.71s/case。
- 注意：`eval/runner.py` 中 v2 评测固定传 `verification_level="static"`，与线上默认 `sandbox` 验证存在差异；对动态验证占比高的改动，应额外用代表性仓库 + sandbox 模式实测。

---

## 三、确认有效的优化项（建议实施）

> 编号沿用前一轮建议列表；需先评测的 T14–T18 见第四节，T19–T20 的确认结论放在本节末尾。

### T1. 去掉多余的 `read_digest` 首个回合 — 高置信

- **现状**：Hunter 系统提示词首句要求 `Read the Blackboard digest first with blackboard_ops(action="read_digest")`（`prompts.py:16`）；Critic 同样要求对全部 hop 读取 digest（`prompts.py:62`）。但 `_hunters`（`orchestrator.py:1091`）和 `_review`（`orchestrator.py:1186`）已经把 `blackboard_digest` 放进初始任务 JSON。
- **改进**：系统提示改为“初始任务已含 digest；仅当需要最新黑板状态时再调用 `read_digest`”，并保留该工具可用。每个 Hunter/Critic 至少省 1 轮完整调用（含 ~2–3.7k 固定前缀 + 该轮输出 + 后续历史重发）。
- **效果**：按角色和切片数复利，属于最低风险、立即可验证的改动。

### T2. 精简 Hunter 的 signals / entry_points / 证据包 — 确认有效

- **现状**：
  - `_hunters` 把 `signals`（`SastSignal` 全字段，含 `message`、`snippet`）序列化进任务（`orchestrator.py:1092-1094`）。
  - 多工具会填充 `snippet`：semgrep/opengrep 取 `extra.lines`（`normalizer.py:126-136`）、bandit/gosec 取 `code`、SARIF 取 `region.snippet.text`；osv 的 `message` 最长可到 1000 字符（`normalizer.py:224`）。
  - `_packet`（`orchestrator.py:1073-1084`）超过 12,000 字符 / 240 行即落 artifact，只返回 preview，Agent 往往再花一轮 `read_artifact`。
- **改进**：
  - packet 中 `snippet` 截断为最多 2–3 行，`message` 截断到约 200–300 字符；完整内容由 `query_signals`/`read_code` 按需读取。
  - 明确初始 packet 目标大小低于阈值（如 < 6–8k 字符），避免 spill 导致额外交互回合。
  - `blackboard_digest` 的“Submitted candidates”在跨 Agent 复制时，仅在 `relevant_files` 为空或相关时保留摘要并限条数；避免随任务推进线性膨胀（`store.py:276-284`）。
- **提醒**：不要全量删除 `snippet`（部分工具信号依赖它快速定位），保留截断版本即可。

### T3. 显式开启 `parallel_tool_calls` 并推广批量查询 — 确认有效，端点相关

- **现状**：提示词要求“Batch 3–6 independent calls in one turn”（`prompts.py:18`），但 `AgentRunner` 调用网关时未传 `parallel_tool_calls`（`loop.py:347-352`、`gateway.py:138-189` 仅支持 `tool_choice`）；适配器层 `litellm_adapter.py:323` 本可透传。`_dispatch` 会对同一回合的只读工具使用 `asyncio.gather` 并行执行（`loop.py:470`），能力已具备。
- **改进**：
  - 在 `AgentConfig`/`LLMGateway` 增加可选的 `parallel_tool_calls=True`，并在支持该参数的 OpenAI-compatible 提供方启用；不支持的原生适配器（`NATIVE_ONLY_PROVIDERS`）自动跳过或按配置关闭。
  - 为 `read_code` 增加多文件/多区间一次读取的参数（或汇总批量读取工具），进一步降低“每轮 N 个调用 → 跨轮重发历史”的乘数。
- **注意**：部分提供方默认禁止并行工具调用，开启前需按 provider 能力判定；不改动时并行读取仍取决于模型是否主动输出多个 tool_call。

### T4. 调整上下文 spill / compact 阈值并压缩 assistant 历史 — 确认有效（含更正）

- **现状（更正此前表述）**：
  - `ContextManager` 的构造默认值为 6,000 字符 / 120 行（`context.py:73`），但编排器实际传入的是 `MAX_INLINE_CHARS=12_000`、`MAX_INLINE_LINES=240`（`orchestrator.py:681-683`、`artifacts.py:11-12`），**生效阈值是 12,000 字符 / 240 行**。
  - `append_tool_result` 超限时存 artifact，会话内仅保留 1,000 字符 / 12 行预览（`context.py:113-121`）。
  - `compact` 仅在估算超过 `max_context_tokens * 0.72`（128,000 × 0.72 ≈ 92,160 tokens）时触发，且只压缩 `role="tool"` 消息（`context.py:125-147`）；assistant 消息（含长 `content`/`reasoning_content`）与 user 消息不参与压缩。
- **改进**：
  - 将探索类工具的 spill 阈值降至约 2,000–4,000 字符 / 40–60 行（保留写操作与证据提交的保护标记）。
  - 下调 `compact` 触发阈值（如 0.5–0.6），并增加 assistant 长消息压缩：保留 `tool_calls` 结构与关键 decision，仅缩短 `content`/`reasoning_content` 或将其归档为 artifact 摘要。
  - 验证 `recent_turns=4` 是否适合所有角色；Critic/Verifier 可能只需保留 2–3 轮。

### T5. 裁剪历史中的 `reasoning_content` — 确认有效，需 provider 策略

- **现状**：`loop.py:393-394` 把每轮 `chunk["reasoning_content"]` 写回 assistant 消息；`LLMMessage.to_dict` 对 assistant 输出 `reasoning_content`（`types.py:104-108`）；`TokenEstimator.estimate_messages_tokens` 明确计入该字段（`tokenizer.py:212`）；OpenRouter 适配器还把它转成 `reasoning` 字段回传（`litellm_adapter.py:291-292`）。
- **影响**：推理模型（尤其高 reasoning effort）每轮产生的推理文本会被永久带入该 Agent 的后续每一次请求，并随上下文增长反复计费；同时使每轮前缀变化，破坏前缀缓存稳定性。
- **改进**：在 `LLMService`/适配器层实现 `reasoning_history_policy`：
  - 默认不把历史 assistant 消息中的 `reasoning_content` 随下一轮发出，只保留当前轮生成用的实时流式推理用于展示/监控；
  - 对确实要求回传 thinking 的路由（部分 Anthropic/推理路由）按最近 N 轮白名单保留，旧轮次剥离或替换为短摘要；
  - 该策略应可配置并按 provider 单元测试覆盖。
- **提醒**：必须逐一核对目标供应商对“带 tools 的推理模式是否要求回传 reasoning_content”的规定；策略需在 `eval` 上确认不降低 `finish_reason` 质量或工具调用正确性后再全量启用。

### T6. 工具 Schema 瘦身 — 确认有效

- **现状**：实测每轮固定工具 Schema 1.7k–3.0k tokens（见 2.1）。`blackboard_ops` 通过继承 union 生成包含所有 action 字段的大 schema（`tools/blackboard.py:68-117`），每个角色实际只允许少量 action，却仍携带完整 union。
- **改进**：
  - 为每个角色生成**仅含该角色允许 action 字段**的独立 `blackboard_ops` schema（`_AssignedBlackboard` 已限制 `allowed_actions`，`assignments.py:670-692`，但 schema 未按角色裁剪）。
  - `FindingInput` 只向 Hunter 暴露 `_CANDIDATE_FIELDS` 中的 14 个字段；下游字段（`critic_verdict`、`verification_*`、`poc_*`、`hard_gate_*`、`fingerprint`、`remediation_guide`、`fix_diff` 等）仅保留在服务端模型/落库层。实测 `submit_candidate_finding` 从 710 tokens 降至约 415 tokens（同分词器、同描述）。
  - 缩短工具描述中重复的说明；复杂约束留在系统提示与校验错误中。
- **收益**：属于“每轮都省”的固定成本，5k–10k 轮规模下复利显著；服务端 Pydantic 校验与 HardGate 不变，不降低质量。

### T7. Prompt Cache 断点优化 — 确认有效（限 Anthropic/Claude 路径）

- **现状**：`PromptCacheManager.supports_caching` 只对 Claude/Anthropic 与 OpenRouter Anthropic 路由启用（`prompt_cache.py:105-121`；`litellm_adapter.py:293-296`）。`mark_static_prefix` 把单个 `cache_control` 断点放在 `messages[1]`（初始 task 消息）末尾，并要求 system+该消息合计 ≥1,000 tokens（`prompt_cache.py:129-138`）。
- **问题**：`messages[1]` 含每个 Agent 独有的 digest/slice/task JSON，导致：
  1. system+tools 这段所有同角色 Agent 共享的稳定前缀没有被独立缓存；
  2. 断点之后的内容每个 Agent 都不同，跨 Agent 无法命中，缓存创建成本反而被支付在易变内容上。
- **改进**：
  - 将断点拆为两层：`system`（覆盖 tools+schema+系统提示的稳定前缀，跨同角色 Agent 共享）与初始 task 消息末尾（单 Agent 多轮内复用；Anthropic 支持多个 cache breakpoints）。
  - 保持工具 Schema 排序稳定（`loop.py:306` 已按名称排序，应保持并加测试防回归）。
  - 对于 OpenAI/DeepSeek 等自动前缀缓存端点：无需显式 marker，但应保证消息顺序为 `[稳定 system + 稳定 tools] → [动态 task] → 历史`，并避免在 system/工具定义中插入时间戳等易变内容。

### T8. 修正 `audit_profile` 默认值与入口不一致 — 确认有效（新发现）

- **现状**：
  - 前端 `CreateTaskDialog` 构造请求时未提交 `audit_profile`（`frontend/src/components/audit/CreateTaskDialog.tsx:290-308`），前端类型虽有该字段（`agentTasks.ts:263`）。
  - 后端 `AgentTaskCreate.audit_profile` 默认 `AuditProfile.DEEP`（`agent_tasks.py:168,184-187`），`pipeline.py:32` 默认也为 `deep`，`persistence.py:1652` 缺省回退 `"deep"`。
  - `orchestrator._hunter_iterations` 仅在 `audit_profile == "standard"` 时返回 30，否则返回 50（`orchestrator.py:213-221`）。
- **结论**：当前从 Web 界面创建的 standard 引擎任务，实际运行在 `deep` 档位，Hunter 每片获得 50 轮上限而非 30。这既消耗 token，也放大了失败重试/长尾子 Agent 的成本。
- **改进**：产品层面二选一并测试：
  - 将 standard 引擎的默认 `audit_profile` 对齐为 `standard`（或在任务弹窗提供档位开关并默认 `standard`）；
  - 若需保持“深度全仓扫描”，则显式在 UI 展示当前档位，避免隐式默认造成预期偏差。
- **核对备注**：`audit_profile` 目前只影响 Hunter 迭代上限（grep 全引擎仅 `orchestrator.py:221` 一处使用），不是两套不同流程；这一点也应写入 UI 说明。

### T9. 事件驱动流水线，打掉阶段屏障 — 确认有效（中等改造）

- **现状**：`_phases` 严格串行 `baseline → architect → hunting → critic → verification`（`orchestrator.py:1275-1293`）；`_hunters` 先 `hunt_group` 跑完所有初始切片，再计算并执行 variants（`orchestrator.py:1138-1145`）。Critic 只有在全部 Hunter/variants 结束后启动，Verifier 等全部 Critic 结束。
- **改进方向**（从低到高分阶段落地）：
  1. **切片内并行**：variants 与剩余 pending 切片一起进入统一任务池；Cherry-pick 可立即执行的切片，不依赖批次全部完成。
  2. **Hunter → Critic 流式化**：HardGate 通过的候选立即入队 Critic（同文件仍顺序处理或按 T10 批处理），而不等待整个 hunting 阶段结束。
  3. **Critic → Verifier 流式化**：Critic accepted/downgraded 后立即入队验证，同时保留现有预算预留（`_compute_review_budget_reserve`）。
  4. **Baseline 与 Architect 重叠**：`_baseline` 建完索引后即可启动 Architect 的探索（只需语言、repo_map、入口），SAST 并行跑完后由 `_architect` 末尾的 `slicer.plan` 统一合并信号与建议。
- **约束**：需保留检查点/恢复语义、`max_concurrency` 并发上限与 `token_budget` 预留；建议用任务级 feature flag 灰度 + eval 验证，先做 1、2 再做 3、4。

### T10. Critic 批量复核与 Verifier 分层 — 确认有效

- **现状**：`_review` 固定 `size = 1`（`orchestrator.py:1155`），每个 finding 新建 Critic Agent 和 Verifier Agent；Critic 对同一文件串行（`orchestrator.py:1259-1271`）。而 Critic system prompt 写明 “For EVERY assigned ID call submit_artifact(...)”（`prompts.py:60,75`），提交工具和任务结构支持 `finding_ids` 列表（`assignments.py:475-505`、`orchestrator.py:1185-1192,1240`）。
- **改进**：
  - **Critic**：同文件批次 `size=3~5`，继续按文件分组串行以保留“先裁决可见、避免互相判重”的语义。批内共享一次固定前缀与文件上下文，总轮数上限从 `30 × n` 降至 `max(30, 15×n)`。
  - **Verifier**：先对低风险/纯静态 finding 批量（保留每项独立提交记录），动态 PoC 类仍单条执行以维持沙箱证据归属（`_SandboxEvidence` 当前按会话/调用收集，见 `assignments.py:203-390`）。后续可让批内各 finding 独立 `sandbox_exec` 并在提交时按 `finding_id` 归档。
- **额外收益**：同文件/同漏洞族多候选在同一个 Critic 上下文中可做更一致的根因比较与定级，有助于提升准确率而非单纯省 Token。

### T11. 收紧迭代上限与确定性早停 — 确认有效（需评测）

- **现状**：Architect 30（`orchestrator.py:1013`）、Hunter 30/50（`213-221`）、Critic `max(30, 15 × len(ids))`（`1240`）、Verifier 静态 12 / 动态 40（`223-224`）。停止依赖 `complete_slice` / `submit_artifact` 或达到上限；仅有重复工具调用 `stall_limit=3` 和 last-3-round wrap-up 提示（`loop.py:307,326-337`）。
- **改进**：在编排器/AgentRunner 增加确定性结束判定，不依赖模型自觉：
  - 所有 assigned signals 已 triage 且没有新候选 → 下一轮仅允许收尾提交，随后结束；
  - 连续 N 轮无新增读取/无新证据/无新提交 → 强制 wrap-up；
  - 为强模型/弱模型或角色设置不同 `max_iterations`（如 static Verifier 12→6–8、Critic 批内每项约 4–6 轮）；
  - 保留“发现明显未完成证据链时允许延长”的例外，避免硬切造成漏报。
- **注意**：迭代收紧可能与 recall 冲突，务必在 `eval` 上与原始上限做对照。

### T12. 降低检查点写入频率 — 确认有效

- **现状**：`AgentRunner._drive` 启动即 `_save()`（`loop.py:303`），每轮模型完成 `_save()`（`382`），写操作前 `_save()`（`466`），每个工具结果 `_record` 结束 `_save()`（`500`）。`_save()` 通过 `orchestrator._agent.save`（`orchestrator.py:696-799`）更新节点与 `on_checkpoint` 回调；`persistence.on_checkpoint` 每次执行 `journal.flush()` + `persist_checkpoint()`（`persistence.py:1692-1708`），无 snapshot 时写入 live `AgentCheckpoint` 行（`_LIVE_CHECKPOINT_TYPES` upsert，`persistence.py:266-360`），有 snapshot 时 `sync_pipeline_state()`。
- **问题**：`checkpoint["context"] = context.snapshot()` 深拷贝全部消息与 artifacts（`context.py:149-153`）；在一个 50 轮、多工具结果的 Agent 中，单次序列化体积随历史近似 O(n) 增长，每个工具调用都执行一次，整体近似 O(n²) 序列化与 DB 往返；同时工作线程/事件循环压力会影响墙钟耗时。
- **改进**：
  - 非关键中间态改为内存/轻量 append-only journal 缓冲，按时间或轮数 debounce 持久化（如每 2–4 轮或每 5–10s，以及状态转换/完成/写操作时立即刷盘）；
  - 或者对 `tool_result` 只追加增量事件，周期性合并成完整 checkpoint 快照；
  - `_FULL_SLICE_INTERVAL=16` 只控制 slice 级黑板快照频率（`orchestrator.py:65,1128`），不改变每工具调用一次的 Agent 保存，需区分处理。
  - 保持“写操作前先持久化 intent”的崩溃一致性约束（`loop.py:464-468`、`in_flight_write`），不可为降频牺牲恢复正确性。

### T13. Baseline SAST 并发槽与结果缓存 — 确认有效（含更正）

- **现状（更正此前表述）**：
  - 默认 SAST 引擎是 `opengrep`，且 `SAST_INTERFILE=True` 默认开启（`backend/app/core/config.py:209-212`），`run_sast` 会对 opengrep 加 `--enable-interfile`（`runner.py:132-136`）。
  - `CPU_SLOTS=2`（`runner.py:25`），SAST 任务权重为 `SEMGREP_JOBS=2`（`runner.py:26,393`），会同时占用两个槽位；因此 **SAST 运行期间不能与其他扫描器并行**（不是“等 semgrep 结束才开始其他”，而是抢占两槽后独占）。其他工具（gitleaks/osv-scanner/bandit/gosec/cppcheck/flawfinder/phpstan）权重为 1，只能等槽位释放或抢先运行。
- **改进**：
  - 将 opengrep 设为 `--jobs=1` 并把 SAST 权重降为 1，释放另一槽给 gitleaks/osv 等轻量扫描器并行（是否降低 opengrep 速度需实测；sandbox CPU 上限默认 2，可在系统配置调整，须防 OOM/CPU 争抢）。
  - 基线结果按 `(source_fingerprint, SAST_ENGINE, SAST_INTERFILE, 规则/镜像版本)` 缓存到任务/项目级存储，重跑时直接复用 baseline signals；`source_fingerprint` 已在 `_pin_source` 写入 `task.audit_plan`（`persistence.py:1444-1451`、`workspace_loader.py:43`）。
  - 缓存必须按项目与权限作用域隔离，规则/镜像/选项变更时失效。

### T19. 角色级模型与推理强度 — 部分确认

- **已具备**：API `role_model_overrides`（`agent_tasks.py:146-169,853-881`）、前端 `RoleModelOverrides.tsx` 组件与类型/文案存在，但未被 `CreateTaskDialog`/`AgentAudit` 页面引用；当前任务默认所有角色使用所选 LLM profile 的模型。`orchestrator.py:151-162` 按角色克隆 `LLMService.with_model` 并构造 `AuditGateway`。
- **未具备**：按角色设置 `reasoning_effort`。当前 `reasoning_effort` 来自 LLM profile 配置（`llm_config.py` 存储字段、`config.py` 的 `llmReasoningEffort`），`AgentRunner`/`AuditGateway.stream` 未传入 per-role/per-call effort；需要新增任务/角色级字段并透传到 `chat_completion_stream`（`service.py:556-581` 已支持参数）。
- **建议**：确认是否重新在任务创建 UI 接入角色模型选择（此前产品上暂缓）；先提供 API/配置能力，再用 eval 对比“强模型 Hunter/Verifier + 便宜模型 Critic/Architect”等组合对成本与召回的影响。

### T20. 输出 token 预留与角色上限 — 确认有效（需防截断）

- **现状**：`LLMConfig.output_token_limit` 在未传 `max_tokens` 时：启用推理 effort 至少 32,768；DeepSeek 至少 8,192；其他云端至少 16,384（`types.py:64-73`）。`AgentRunner` 未设置 `AgentConfig.max_tokens`（默认 `None`），因此每次调用都按该大值向 `TokenBudget.reserve` 预留（`gateway.py:146-147`、`budget.py:60-68`）。
- **影响**：在设置了 `token_budget` 的任务中，高额输出预留会让并发调用更快触碰预算、触发 `_PendingSettlement` 等待或提前 `budget_exhausted`；但计费按实际 usage 结算，不设上限时预算不因此多花。
- **改进**：按角色/调用类型传入合理 `max_tokens`（探索型读工具调用可较小，提交类工具需能容纳完整 JSON）；必须先确认工具调用 JSON 上限不会触发 `finish_reason="length"`（`gateway.py:186` 会把受限预算下的 length 直接视为预算耗尽）。

---

## 四、需先评测/有条件实施的方向

### T14. 确定性索引预置调用链 / outline / 入口摘要

- **可行依据**：索引已有 `list_entrypoints`、`get_call_hierarchy`、`get_file_outline`、`risk_score`（`intelligence/indexer.py`、`intelligence/service.py:32-41,197`），且 read/查询是毫秒级本地操作。
- **风险**：预置内容与现有任务 JSON 可能重叠（digest 已包含入口/摘要），若无脑放大会直接增加每轮固定输入；必须先用评测比较“轮数减少量 vs 输入 token 增加量”，只保留高价值信息（例如高风险 sink 的确定性 caller 链、目标文件 outline 的精简版）。

### T15. SAST 信号可达性过滤与安全模式预判

- **可行方向**：用调用图可达性、跨工具去重、已知安全模式（参数化 SQL、转义、路径 containment、shell=False 等）做前置分级，降低噪声和 Critic/Verifier 负担。
- **风险**：安全模式误判会直接造成漏报；可达性分析对动态调用/反射存在盲区。
- **建议**：第一版只做**排序/优先级**和软提示（不丢弃信号），把“硬过滤”留给有评测数据支撑的高置信规则，并记录被过滤原因供审计。

### T16. 从已有 finding 自动扩展同类变体 — 确认有效

- **现状**：`RiskWeightedSlicer.variants` 仅依据 `snapshot["custom_rules"]` 中 Hunter 通过 `run_custom_rule` 记录的 `signal_ids` 生成变体（`slicer.py:321-390`）；若 Hunter 未主动写 custom rule，则不会扩展。
- **改进**：当 Hunter 提交“危险 sink / 不安全 wrapper / 缺失校验模式”类 finding 后，确定性扫描索引中同 symbol 调用点、同类 sink 模式（`ast_search` 或索引调用点查询），自动生成 `variant_expansion` 切片（仍受 `MAX_VARIANT_SLICES=8` 限制）。该流程不依赖额外 LLM 探索，召回提升明显且边际 Token 低。

### T17. 轻量 taint — 不建议未经评测直接引入

- 原表述“Standard 没有 taint backend，但 opengrep 已有 interfile 能力”需要更正：**opengrep 已经是默认 SAST 引擎且 interfile 默认开启**（`config.py:210-212`、`runner.py:132-136`），并非未启用能力；Standard 的 `create_taint_backend` 返回 `None` 只是没有独立的 Joern/CodeQL 流分析后端（`backends/base.py:208-216`）。
- 应先统计 `repo_stats["baseline_sast"]["tool_stats"]` 与 eval 中各工具对真阳性/假阳性的贡献，再评估是否需要额外数据流引擎；此前轻量 taint 已被撤回，重做前必须明确增量收益与复杂度。

### T18. 跨任务缓存 SAST / Architect 计划

- `source_fingerprint` 与 `workspace_fingerprint` 已建立（`workspace_loader.py:43`、`persistence.py:1444`），可复用。建议缓存键：`project_id + source_fingerprint + SAST_ENGINE + SAST_INTERFILE + 规则/镜像版本`。
- 缓存内容：baseline SAST 归一化信号、Architect 的 `architecture_plan`（defense/taint spec/entry_points/slices）。必须注意：
  - 按项目权限隔离，不跨用户泄露其他项目元数据；
  - 规则集/引擎版本或仓库排除模式变化时失效；
  - 增量任务仅重审变更文件及其直接调用方（需先稳定文件级指纹）。

---

## 五、对上一轮回答的修正点

1. **上下文 spill 阈值**：上一轮写成 6,000 字符 / 120 行；实际编排器传入 `MAX_INLINE_CHARS=12_000` / `MAX_INLINE_LINES=240`（`orchestrator.py:681-683`），6,000/120 只是 `ContextManager` 未被使用的默认形参。
2. **SAST 并发行为**：上一轮描述为“gitleaks/osv 等全部等 semgrep 结束”；实际是 `CPU_SLOTS=2` 下 SAST 权重 2 独占两槽，其他扫描器在 SAST 运行期间无法并行，抢槽顺序影响先后但不改变独占事实（`runner.py:25-26,173,393`）。
3. **opengrep interfile**：上一轮说“opengrep 已有 interfile 能力”暗示未用；实际默认引擎就是 opengrep 且 `SAST_INTERFILE=True`（`config.py:210-212`），不需要为 interfile 单独接线。
4. **`audit_profile` 实际生效值（新发现）**：前端弹窗不提交该字段，API 默认 `deep`，所以当前 Web 入口创建的 standard 引擎任务使用 Hunter 50 轮（deep）而不是 30 轮（standard）；这是独立的成本问题。
5. **eval 基线代表性**：`eval/runner.py` 的 v2 评测强制 `verification_level="static"`，线上任务默认为 `sandbox`；对 Verifier/沙箱验证相关改动，不能只看 `golden_v1` 基线耗时。
6. **工具 Schema 合计值**：上一轮给的是粗算值；本文档按实际 `assignment_tools` 替换后的角色工具集用项目 `TokenEstimator` 重算（Architect 2,521 / Hunter 3,035 / Critic 1,742 / Verifier 2,564；不含消息封装开销）。

---

## 六、推荐实施顺序与验收

### 第一批（低风险、立即做）

| 项 | 改动 | 验收指标 |
| :--- | :--- | :--- |
| T1 | 提示词取消强制首调 `read_digest` | Hunter/Critic 平均轮次下降，tokens/TP 不升，recall 不降 |
| T8 | 对齐 `audit_profile` 默认值或 UI 显式选择 | standard 任务 Hunter 上限/实际轮次分布符合预期 |
| T6 | 按角色裁剪 `blackboard_ops` 与 `FindingInput` Schema | 每轮固定 token 下降（预计 Hunter -1.5k~2k/轮） |
| T4（部分） | 收紧工具输出 spill 阈值 + 压缩 assistant 长内容 | 单 Agent 平均输入 token、artifact 读取轮次下降 |
| T12 | 检查点写入 debounce，保留写前 intent 持久化 | 墙钟耗时/DB 写入次数下降；中断恢复测试通过 |
| T2 | signals packet 截断/去冗余 | Hunter 初始任务大小、read_artifact 回合下降 |

### 第二批（中等改造）

| 项 | 改动 | 验收指标 |
| :--- | :--- | :--- |
| T5 | provider-aware `reasoning_content` 历史裁剪 | 输入 token 显著下降、缓存命中率上升，工具调用成功率不降 |
| T10 | Critic 同文件批量（3–5）+ Verifier 静态批量/动态单条 | 子 Agent 数、总 tokens 下降；FP 拦截率、recall 不降 |
| T7 | Prompt Cache 双断点（Claude 路径） | 跨 Agent 缓存命中率提升，费用下降 |
| T11 | 迭代上限收紧 + 确定性早停（先评测后启用） | 长尾 Agent 耗时下降，recall 无回退 |
| T9（1–2） | variants 与初始切片并池、Hunter→Critic 流式化 | 端到端墙钟下降；预算/恢复语义正常 |

### 第三批（先评测/灰度）

| 项 | 改动 | 验收指标 |
| :--- | :--- | :--- |
| T3 | 显式 `parallel_tool_calls` + `read_code` 批量读取 | 平均轮次、墙钟下降，且 provider 兼容 |
| T20 | 角色级 `max_tokens` 预留优化 | 受限预算任务的完成率与耗时改善，无 length 截断 |
| T13 | SAST 槽位调整与基线缓存 | baseline 阶段耗时下降，重复任务跳过扫描 |
| T14/T15 | 确定性上下文预置、信号分级（先只做排序/软提示） | tokens/TP 与 recall 同向改善，过滤可追溯 |
| T16 | 从 finding 自动生成同类变体切片 | 召回提升，单位真阳性成本不升 |
| T18/T19 | 跨任务缓存、角色模型/推理强度接入 | 重复审计成本下降；不同模型组合的收益有评测记录 |

### 评测命令与指标

- 使用 `backend/eval/runner.py` 运行 `golden_v1` 与自建代表性基准；同时记录：
  - 总 tokens、prompt/completion tokens、uncached prompt tokens、缓存命中率；
  - tokens/TP、cost/TP、平均与 P95 wall-clock、平均轮次、子 Agent 数；
  - micro/macro F1、patched-FP rate、HardGate pass rate、Critic FP interception rate。
- 对涉及 Verifier/沙箱的改动，应补充 `verification_level="sandbox"` 的端到端对比（`eval/runner.py` 的 v2 固定 static，不能代表线上默认）。

---

## 七、涉及的主要文件索引

| 文件 | 说明 |
| :--- | :--- |
| `backend/app/services/audit_engine/agents/orchestrator.py` | 阶段调度、角色 Agent 创建、迭代上限、上下文参数、复核池 |
| `backend/app/services/audit_engine/runtime/loop.py` | 模型循环、tool 调度、上下文 compact、checkpoint 触发 |
| `backend/app/services/audit_engine/runtime/context.py` | 工具输出 spill、历史压缩 |
| `backend/app/services/audit_engine/runtime/gateway.py` | Token 预留、输出上限、流式 usage |
| `backend/app/services/audit_engine/agents/prompts.py` | 角色系统提示词 |
| `backend/app/services/audit_engine/agents/assignments.py` | 角色工具替换、提交校验、沙箱证据统计 |
| `backend/app/services/audit_engine/tools/submissions.py` | `FindingInput` 与 `_CANDIDATE_FIELDS` 过滤 |
| `backend/app/services/audit_engine/tools/blackboard.py` | `blackboard_ops` union schema |
| `backend/app/services/audit_engine/sast/runner.py` | Baseline SAST 工具编排与并发槽 |
| `backend/app/services/audit_engine/agents/slicer.py` | 切片规划与变体扩展 |
| `backend/app/services/audit_engine/persistence.py` | 检查点持久化、`source_fingerprint`、任务配置映射 |
| `backend/app/services/llm/prompt_cache.py` | Prompt Cache 断点策略 |
| `backend/app/services/llm/types.py`、`adapters/litellm_adapter.py` | `output_token_limit`、消息序列化与推理字段透传 |
| `backend/app/api/v1/endpoints/agent_tasks.py` | `AgentTaskCreate` 默认值、`role_model_overrides` |
| `frontend/src/components/audit/CreateTaskDialog.tsx` | 任务创建请求字段 |
| `backend/eval/runner.py`、`backend/eval/baselines/v2_baseline.md` | 评测入口与基线数据 |

---

## 八、实施记录（2026-12-28）

按要求完成第一、二、三批改进，**T19（角色级模型/推理强度）与 T20（角色级 max_tokens）未实施**。改动均未提交（工作树状态）。验证：`tests/audit_engine`（除历史上已存在的 2 个 `test_db_evolution` 失败）+ `tests/test_prompt_cache.py` + `tests/test_llm_config_chain.py` 共 611 passed；新增 `tests/audit_engine/test_optimizations.py`（12 项）；前端 `CreateTaskDialog.test.tsx` 5 passed。

### 第一批

| 项 | 实施内容 | 文件 |
| :--- | :--- | :--- |
| T1 | Hunter/Critic 系统提示改为“初始任务已含 digest，仅在需要最新黑板状态时再调 read_digest” | `agents/prompts.py` |
| T8 | `AgentTaskCreate.audit_profile` 默认不再强制 `deep`：未显式指定时按 `engine_mode` 取 `standard`/`deep`（显式值保留）；前端创建弹窗显式提交 `audit_profile`；`AuditPipelineConfig` 默认 `standard`；persistence 回退值改为 `standard` | `api/v1/endpoints/agent_tasks.py`、`CreateTaskDialog.tsx`、`pipeline.py`、`persistence.py` |
| T6 | `FindingInput` 改为仅暴露 14 个 Hunter 候选字段（`extra="ignore"`，下游字段不再出现在 schema；实测 670→424 tokens）；`SummaryInput` 去掉 `author_agent_id` 并由服务端补写 | `tools/submissions.py`、`tools/blackboard.py` |
| T4 | 探索类工具（`EXPLORATION_TOOLS`）spill 阈值收紧到 4,000 字符 / 60 行（写操作仍 12,000 / 240）；`compact` 触发阈值 0.72→0.55；assistant 长 `content`/`reasoning_content` 归档缩短并保留 `tool_calls`；Critic/Verifier 默认 `recent_turns=3` | `runtime/context.py`、`agents/orchestrator.py` |
| T12 | 只读工具结果不再逐个 checkpoint：同一模型回合的只读结果合并到下一次模型调用前落盘；写操作 intent/结果、终态、错误、回合边界仍立即持久化 | `runtime/loop.py` |
| T2 | Hunter packet 中 `signal` 裁剪（`message` ≤280 字符、`snippet` ≤3 行/300 字符）；`_packet` 超过 8,000 字符才转 artifact（未超阈值直接内联，避免额外 `read_artifact` 回合）；digest 的 Submitted candidates 限 30 条 | `agents/orchestrator.py`、`blackboard/store.py` |

### 第二批

| 项 | 实施内容 | 文件 |
| :--- | :--- | :--- |
| T5 | 新增 `reasoning_policy`（`auto/keep/drop/recent`）：`drop` 供应商不把历史 `reasoning_content` 写入会话，DeepSeek 等需回传路由仅保留最近 1 轮；`LLMConfig.reasoning_history_policy` + `LLM_REASONING_HISTORY_POLICY` 环境变量；在 `LLMService` 请求构造与 LiteLLM 适配层两端过滤 | `services/llm/reasoning_policy.py`、`types.py`、`service.py`、`litellm_adapter.py`、`runtime/loop.py`、`core/config.py` |
| T10 | Critic 同文件按 4 条成批（同文件串行、批内有序），每批上限 `max(12, 6×n)`；静态 Verifier 4 条成批（动态 sandbox 仍单条以保留证据归属）；提交工具 `remaining` 语义支持批次，批内全部完成即触发终止工具 | `agents/orchestrator.py`、`agents/budget.py` |
| T7 | Claude 路径双断点：`system`（含 tools 估算）跨同角色 Agent 共享 + 首条 user 任务消息跨轮复用；`mark_static_prefix` 增加 `tools` 参数并按各自 token 量决定 | `llm/prompt_cache.py`、`litellm_adapter.py` |
| T11 | 迭代上限收紧：Architect 30→24、静态 Verifier `max(8, 4×n)`、Critic `max(12, 6×n)`、动态 Verifier 保持 40；新增确定性停止：批次全部已提交时注入 `[SYSTEM NOTICE] ... Call <terminal_tool> now` 并强制 `tool_choice=required`，连续无新证据轮次达 `progress_stall_limit=6` 时给出收尾提示（不硬切） | `runtime/loop.py`、`agents/orchestrator.py` |
| T9(1–2) | `_hunters` 改为动态队列工作池：初始切片与变体切片同池，任一 Hunter 结束后立即从 finding/自定义规则扩展变体并回填队列，不再等全批次结束；Hunter 提交候选即唤醒后台 Critic（流式 Hunter→Critic），Critic 与剩余 Hunter 并行，阶段快照按 `critic` 标注 | `agents/orchestrator.py` |

### 第三批

| 项 | 实施内容 | 文件 |
| :--- | :--- | :--- |
| T3 | `AgentGateway.stream` 支持 `parallel_tool_calls`；`AgentRunner` 对支持该参数的 OpenAI-compatible 供应商显式传 `True`，原生适配器（百度/MiniMax/豆包）自动跳过；`read_code` 增加 `batch` 多文件/多区间一次读取（≤12 项） | `runtime/gateway.py`、`runtime/loop.py`、`tools/source.py`、`llm/types.py` |
| T13 | Baseline SAST 改为 `--jobs=1`、槽位权重 1（可与 gitleaks/osv 并行占另一槽）；基线 signal 结果按 `(project_id, source_fingerprint, engine_mode, SAST_ENGINE, SAST_INTERFILE, sandbox_image, exclude_patterns, target_files, languages)` 缓存复用 | `sast/runner.py`、`agents/orchestrator.py`、`cache.py`、`agents/orchestrator.py` |
| T14/T15 | Hunter 任务可选注入 `code_hints.outlines`（前 3 个目标文件各 ≤12 个符号，`*` 标入口）；信号按 severity 排序但**不硬过滤**，附 `signal_priority` 软提示 | `agents/orchestrator.py`、`pipeline.py` |
| T16 | 变体扩展新增确定性来源：由已通过 HardGate 的 high/medium finding 的 `symbol_name`，经本地索引 `find_references` 找到未覆盖调用文件生成 `variant_expansion` 切片（受 `MAX_VARIANT_SLICES` 上限约束） | `agents/slicer.py`、`agents/orchestrator.py` |
| T18 | 跨任务缓存：`cache.py` 文件缓存（项目作用域、源码指纹、引擎/规则/镜像/范围选项、TTL 默认 168h、原子写 0600，可用 `AUDIT_CACHE_ENABLED` / `AUDIT_CACHE_PATH` 控制）；task worker 注入 reader/writer，复用 Baseline SAST 与 Architect 计划，命中时标记 `baseline_sast.cache_hit` / `architect_cache_hit` | `cache.py`、`persistence.py`、`agents/orchestrator.py`、`core/config.py` |

### 未实施 / 说明

- **T19、T20**：按要求未实施（角色级 `reasoning_effort` 与角色级 `max_tokens` 预留）。

### 追加：GitHub 审计 Skills 方法论吸收（2026-12-28，确认后实施）

调研 GitHub 审计 skills（trailofbits/skills、anthropics/claude-code-security-review 等）后，确认**不引入 skills 文件本身**，只吸收两项方法论并加 A/B 开关：

| 项 | 实施内容 | 文件 |
| :--- | :--- | :--- |
| 变体分析升级 | ① `AuditSlice.variant_context` 保存根因种子（finding_id、vulnerability_type、cwe_id、severity、symbol_name、sink 位置/片段、root_cause 摘要）；② 变体切片任务注入 `variant_seeds`；③ `variant_expansion` 专属 Hunter 提示词加入 6 级扩展阶梯（精确重复→语义相近标识符→反向布尔/空值相等→类型边界→文档/代码矛盾→修复不完全）与“候选需反驳”要求；④ T16 新增根因同族文件扩展：按 CWE/vulnerability_type 映射危险操作 token 集合，在索引源文件中扫描生成 `Variants of <type>` 切片（受 `MAX_VARIANT_SLICES` 约束，结果缓存复用） | `blackboard/models.py`、`agents/slicer.py`、`agents/prompts.py`、`agents/orchestrator.py` |
| Critic 裁决卡 | 新增 `CRITIC_TRIAGE_CARD`（改写自 ToB vulnerability-triage-brocards / fp-check，非逐字复制；CC-BY-SA-4.0 来源在 prompts.py 注释标注）：威胁模型完整性、可利用能力≤影响、真实调用路径/标准/文档行为、空值比较与布尔反转、修复成本 vs 危害、证据不靠 CVE/CVSS 权威；`CRITIC_SYSTEM_PROMPT = CRITIC_SYSTEM_PROMPT_BASE + 裁决卡`，原提示词保留为对照组 | `agents/prompts.py`、`agents/orchestrator.py` |
| A/B 评测开关 | `AuditPipelineConfig` 与 `eval.RunConfig` 新增 `critic_triage_card` / `root_variant_expansion` / `variant_seed_context`（默认 true）；CLI 新增 `--no-critic-triage-card`、`--no-root-variant-expansion`、`--no-variant-seed-context`，由 `eval/v2.py` 透传同一 pipeline 配置 | `pipeline.py`、`eval/schema.py`、`eval/runner.py`、`eval/v2.py` |

验证：`tests/audit_engine` + `eval/tests` + `test_prompt_cache.py` 共 496 passed（`test_db_evolution` 历史 2 项失败仍为基线问题）；`test_optimizations.py` 新增 4 项覆盖根因变体切片、变体提示词/裁决卡内容、开/关切换行为与 eval CLI 默认值。流式 Critic 同时改为“提交静默 0.15s 后批量唤醒”，避免两个同批候选被拆成两次 Critic。
- T14/T15/T11 中涉及先评测后启用的部分（T15 硬过滤、T11 与 recall 对照）保持“只排序/软提示、不硬切”的第一版策略，未做 A/B 评测。
- `test_db_evolution.py` 的 2 项失败为基线既有问题（`agent_findings.translations` 迁移测试未随 030 迁移同步），与本次改动无关。
