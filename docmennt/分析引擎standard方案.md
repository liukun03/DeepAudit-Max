# 分析引擎 standard 方案评估与实施记录

> **评估对象**：`engine_mode=standard` + `audit_profile=standard`
> **核对基线**：当前仓库相对上游 `lintsinghua/DeepAudit`（`origin/master` / `v4.0.5`）的 86 个 commit
> **当前状态**：已确认合理的低风险优化已实现；原建议中被判定为不准确、不可行或收益被高估的内容已从本文档删除

---

## 一、已实施优化

### 1. 角色级模型路由

**问题**

`LLMGateway` 早已支持 `role_overrides`，但编排器构造 `AuditGateway(llm_service, self.budget)` 时没有传入；任务只绑定单个 `llm_config_id`，architect / hunter / critic / verifier 共用同一个模型。

**实现**

- `app/services/audit_engine/pipeline.py`
  - `AuditPipelineConfig` 新增 `role_model_overrides: dict[str, str]`，校验并归一化允许的角色键（`architect` / `hunter` / `critic` / `verifier`）。
- `app/services/llm/service.py`
  - `LLMService.with_model(model)`：克隆当前服务配置，基于同一 provider / API key / base URL 切换模型；保留 endpoint 与鉴权配置，并正确沿用自定义 `adapter_factory`。
- `app/services/audit_engine/agents/orchestrator.py`
  - 构造编排器时根据 `role_model_overrides` 创建角色级 `LLMService`，传入 `AuditGateway(..., role_overrides=...)`；
  - 任务结束时关闭由编排器创建的克隆服务。
- `app/services/audit_engine/persistence.py`
  - 从任务的 `agent_config.role_model_overrides` 读取配置并传入 `AuditPipelineConfig`；
  - `task_adapter` 改为按 `(provider, model, base_url)` 缓存 adapter，使角色覆盖模型实际生效并可统一关闭。
- `app/api/v1/endpoints/agent_tasks.py` / `app/models/agent_task.py`
  - `AgentTaskCreate` 新增 `role_model_overrides` 请求字段，校验空值并存入 `agent_config`；
  - `AgentTask` / `AgentTaskResponse` 暴露归一化后的 `role_model_overrides`；
  - 同步更新 `frontend/src/shared/api/generated.ts`；
- `frontend/src/components/agent/RoleModelOverrides.tsx`
  - 新增共享角色模型配置组件（支持四角色模型输入、按所选配置拉取可用模型、清空覆盖），**相关代码保留**；
  - 当前任务创建界面暂不接入该组件：不展示角色模型配置，不提交 `role_model_overrides`，任务默认全部角色使用所选 LLM 配置中的模型；
  - 相关类型 `RoleModelOverrides`、文案与前端 API 字段保留，供后续重新接入。

**使用示例（目前仅 API 可显式指定）**

```json
{
  "project_id": "...",
  "role_model_overrides": {
    "architect": "flagship-model",
    "hunter": "flagship-model",
    "critic": "cheap-model",
    "verifier": "cheap-model"
  }
}
```

> 当前状态（2026-12-26）：任务界面暂不接入角色模型配置，任务运行默认由所选 LLM 配置的模型处理所有角色；后端角色路由能力与前端共享组件代码保留，待后续产品方案确定后再接入。仅支持在同一 LLM profile 内按角色切换模型；不同角色使用不同 provider / 密钥属于后续能力。

**验证**

- 新增 `test_profile_iteration_budgets_and_role_model_routing`，验证角色路由配置、空白裁剪、非法角色拒绝以及默认回退。
- 新增 `test_create_task_persists_role_model_overrides`，验证 API 请求、响应与数据库持久化。
- `tests/audit_engine/test_runtime.py` 中原有 `role_overrides` 单测继续通过。

---

### 2. 迭代预算与档位优化

**问题**

原编排器对 hunter 一律给 50 iterations，verifier 一律给 40 iterations；`quick` 档才有降档映射，`standard` 档没有对应逻辑。

**实现**

位于 `app/services/audit_engine/agents/orchestrator.py`：

- 新增 `_hunter_iterations(slice_)`：
  - `quick`：沿用 `_iterations(50)` → 20；
  - `standard`：P0 / P1 及大切片 30；
  - `deep`：P0 / P1 及大切片 50；
  - P2 小切片（≤3 文件且 <12 signals）：24（standard 与 deep 均适用）。
- 新增 `_verifier_iterations(sandbox_dynamic=...)`：
  - 动态 sandbox 可用时保留 40 iterations（Tier A / Tier B 可能多轮）；
  - 静态档（`verification_level=static` 或 sandbox 不可用）降为 12 iterations，匹配提示词中 Tier C 2–5 轮的要求；
  - `quick` 档仍跳过 verification 阶段。
- wrap-up 提示无需改：`loop.py` 已按 `max_iterations - wrap_up_turns` 自动联动。

**验证**

- 更新 `test_iteration_retry_grants_four_turns_and_requests_submission` 以 P2 小切片 24 轮为准，仍验证重试 4 轮与 wrap-up 提示行为。
- 新增档位/verifier 迭代预算断言。
- `tests/audit_engine` 全量 399 项测试通过。

---

### 3. standard 档真实差异化与参数清理

**问题**

- `RiskWeightedSlicer.__init__` 接收的 `audit_profile` 参数从未使用，造成语义漂移；
- standard 与 deep 的编排完全一致。

**实现**

- `RiskWeightedSlicer` 移除未使用的 `audit_profile` 参数，仅保留有效的 `max_slices`；
- standard 档通过 hunter 迭代预算差异化：standard 30 轮、deep 50 轮；复杂 / P0 / P1 / 大切片仍保留足够深度；
- `quick` 档维持既有策略：切片上限 6、各角色降档迭代、跳过 verification；
- 更新相关测试中的旧构造调用与 profile 断言。

> 说明：本次未改变“standard 按 P2 覆盖率截断”的策略。当前切片计划仍保证全仓覆盖；是否按产品定位截断 P2 覆盖，需要结合检出率预期与报告覆盖率语义由产品确认。

---

### 4. 现状事实修正（保留在文档中的准确结论）

| 维度 | 核实结果 |
|---|---|
| standard 污点 / 数据流引擎 | `create_taint_backend("standard")` 返回 `None`；跨文件数据流依赖 LLM + `symbol_nav` / `call_hierarchy` + HardGate |
| 工具结果内联上限 | orchestrator 实际使用 `MAX_INLINE_CHARS=12_000`、`MAX_INLINE_LINES=240`（`artifacts.py`），不是 6000 / 120（后者仅 `ContextManager` 默认值） |
| 上下文与压缩 | 窗口 128k，compaction 阈值 0.72，`recent_turns=4` |
| 六阶段编排 | `baseline → architect → hunting → critic → verification → report`，standard 走全部执行阶段 |
| Critic / Verifier 批量 | 当前 `size=1`，同文件 critic 串行是刻意保证判重顺序的既有语义 |
| Prompt 缓存 | Anthropic（含 OpenRouter Anthropic）在 litellm 适配层标记 system + 首条 user 静态前缀；`tokens_cached` 已持久化并进入 API / 报告 |
| 快照与增量 | `blackboard_delta` 已用于写操作 metadata；剩余开销是全量 `model_dump` 以计算 delta |
| UI 档位 | 前端创建任务目前只传 `engine_mode`，后端默认 `audit_profile=deep`；显式 `audit_profile=standard` 可通过 API 指定 |
| 队列 / 报告 | 本地 v5 相对上游新增 queue-mode worker、file_scan、服务端报告与活动日志；不改变 standard 多 Agent 审计流程 |

---

## 二、后续待评估项（未实施，需先量测）

以下方向具有潜在价值，但需要先获得数据或完成设计评审，本次不直接改动审计主链路：

1. **hunting → critic → verification 流水线化**
   - 方向可提升 wall-clock，但涉及阶段状态机、检查点恢复、并发槽位竞争与 live board 一致性，复杂度高；
   - 需先埋点测量各阶段耗时占比与可重叠空间，再决定是否实施。
2. **零镜像轻量调用可达性信号**
   - `CodeIndex` 有调用图与符号索引，但 `call_edges` 无参数 / 字段级数据流；
   - 需先以原型评测 source / sink 双端命中 + sanitizer 阻断的误报代价，按 P1 提示信号评估。
3. **Critic / Verifier 批量化**
   - 需先解决同文件判重顺序、验证独立性、verifier `candidate_test_files` 分组与 token 收益测算；
   - 不应按“几行改动 / 固定成本除以 3–4”估算。
4. **上下文压缩阈值调整**
   - 需按 provider / 实际上下文峰值统计后再配置化，避免破坏自动前缀缓存或引发额外 `read_artifact` 回合。
5. **快照增量优化**
   - 需先 profile 确认大仓库下全量快照是瓶颈，再考虑在 `AuditBlackboard` 内做脏记录跟踪。
6. **Verifier `tier_c_static` 校验硬化**
   - 当前 Verifier payload 无 `evidence_chain` / counter-check 字段；需先设计 schema 与确定性校验流程。

---

## 三、已删除的不合理建议

以下原建议已从方案中移除：

| 原建议 | 删除原因 |
|---|---|
| hunting 中期复用 `_FULL_SLICE_INTERVAL` 触发增量 Architect | 16 只是检查点降频节奏；`_architect()` 会原子替换整份 slices，可能重置进行中的切片 |
| Critic 反证证据生成 P2 变体切片 | `related_candidates` 只包含已有候选，不暴露未覆盖文件；`CriticReview` 无切片提案字段 |
| 变体上限改为 `max(8, repo_file_count // 200)` | 大仓库会制造大量 hunter 切片，token / 时延 / 预算风险不可控 |
| Fingerprint 引入 Jaccard 重叠度并改名 | 会破坏稳定 finding_id 与恢复语义；最多只能作为 `possible_duplicate_of` 提示 |
| 批量评审“只需几行 + 配置” | 同文件 critic 串行去重是刻意约束；verifier 批量站点按 batch[0] 文件取测试；改动涉及 prompt / schema / 测试语义 |
| 批量后固定成本直接除以 3–4 | system prompt 与工具 schema 每轮重发，批量轮数近线性叠加时 token 未必下降；digest 上限仅 4000 字符 |
| 直接用 `tokens_cached` 展示到报告作为新改造 | 该统计已持久化并出现在 API / 报告与工作台缓存命中率中，属于验收指标而非新增改造 |
| compaction 阈值直接全局降到 0.5–0.55 | 早期压缩可能丢失证据、增加重读；对自动前缀缓存 provider 可能破坏缓存；需按 provider / 数据实测 |
| 把“工具结果内联上限 6000 字符 / 120 行”作为现状依据 | orchestrator 实际为 12,000 字符 / 240 行；6000 / 120 仅默认值 |
| tier_c 校验直接复用 hunter 的 HardGate evidence_chain | Verifier 提交 schema 没有 evidence_chain / counter-check 字段，HardGate 仅校验 hunter 候选 |

---

## 四、验证结果

- `tests/audit_engine`：**399 passed**
- `tests/audit_engine/test_pipeline.py`、`test_api_v2.py`、`tests/test_openapi_types.py`、`tests/test_task_queue_worker.py`、`tests/test_wave3_engine.py`：**130 passed, 2 skipped**
- 前端 `npm run type-check` 通过；任务创建弹窗相关测试通过
- Ruff 检查所有修改的后端文件：**All checks passed**
- `frontend/src/shared/api/generated.ts` 已由 `backend/scripts/export_openapi_types.py` 重新生成并通过 OpenAPI 同步测试