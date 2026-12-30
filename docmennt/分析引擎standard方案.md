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
   - 2026-12-26 部分实施：动态确认必须有一次命中的 `expect_output`；`tier_c_static` 确认单独记为“静态确认”，`inconclusive` 归为“待复核”（见第五节第 1 项）。`tier_c_static` 的 evidence_chain / 反证字段仍未设计。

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

---

## 五、实施记录（2026-12-26：验证可信度、工具超时、自动重试、沙箱限额）

### 1. “已验证”只给有动态证据的确认（发现状态分三档）

**问题**

- Tier A 只要求沙箱里成功执行过一条命令并有输出，不检查输出内容；模型自填的 `poc_output` 不与真实输出核对。一条 `echo` 就能支撑“已验证”。
- 状态映射只看 `verification_status == "confirmed"`，不看等级：纯静态复核与跑通 PoC 都是 `verified`；`inconclusive` 停在 `new`；`needs_review` 已定义但无人赋值；`task.verified_count` 同样不看等级。

**实现**

- `tools/sandbox.py`：`sandbox_exec` / `sandbox_http` 新增 `expect_output`（Python 正则，非法正则在执行前以 `invalid_arguments` 拒绝）；结果中返回 `expect_output_matched`。
- `agents/assignments.py`：`_SandboxEvidence` 保存每次真实输出，观察记录带 `met` 标记。确认 Tier A/B 必须有一次命中的预期（否则 `missing_expected_evidence`）；模型填写的 `poc_output` 必须引用本次验证的真实输出（否则 `poc_output_mismatch`）；确认时自动填充的 `poc_output` 取命中预期的那次观察。断点续跑时从对话历史恢复证据与预期。
- `persistence.py`：`_is_dynamically_verified` 与 `_review_status` 统一判定，发现状态分三档：Tier A/B 确认为 `verified`（已验证）；`tier_c_static` 确认为 `static_confirmed`（静态确认，读代码认为成立但没有执行证据）；`inconclusive` 为 `needs_review`（待复核）。未验证保持 `new`；人工标记的 `fixed` / `wont_fix` 保留。`task.verified_count` 只统计动态证据。
- `alembic/versions/029_finding_needs_review_split.py`：回填历史数据。`verified + tier_c_static` 改为 `static_confirmed` 并清除 `is_verified`；`new` 且带验证等级的记录改为 `needs_review`。降级可精确还原。
- 报告与工作台：Markdown / HTML / JSON 报告增加“静态确认”计数，结论句改为“X 个已动态验证、Y 个静态确认”。工作台“漏洞与证据链”按 已验证 / 静态确认 / 待复核 / 误报 分组，进度面板同时显示已验证与静态确认数量，处置状态筛选增加“静态确认”。
- `agents/prompts.py`：Verifier 提示词说明 `expect_output` 的用法与拒绝条件。

**边界**

引擎只能确认“声明的预期被真实输出命中”，无法判断 PoC 逻辑本身是否成立（模型仍可无条件打印标记）。这一层抬高的是“已验证”的门槛，不是对 PoC 语义的证明。

### 2. 沙箱工具使用自己的时限

`ToolSpec.self_timed`：`sandbox_exec`（130 秒）与 `sandbox_http`（65 秒）保留各自的类时限，不再被任务级工具超时（默认 60 秒）截断；其它工具仍继承任务级超时。

### 3. 自动重试次数

编排器按 `max_auto_retries` 循环重试（原来写死只重试 1 次），告警显示 `(当前次数/上限)`。默认值 1 的行为不变。

### 4. 沙箱限额进入 Web 系统设置

- `services/system_settings.py`：`sandbox_memory_limit_mb`（256–65536，默认 1024）、`sandbox_cpu_limit`（0.5–16，默认 2.0）、`sandbox_pids_limit`（32–4096，默认 256）。校验在任何写入之前完成，非法更新不产生部分写入；存储值损坏时回退默认值。
- `GET/PUT /api/v1/config/system-settings` 增加三个字段；`AuditPipelineConfig` 增加对应字段；worker 每次运行读取一次，编排器创建沙箱时写入 `SandboxSpec`。因此保存后对新启动的任务生效，运行中的任务保持创建时的限额。
- 前端：系统配置新增「沙箱资源」页签（内存、CPU、进程数，含生效时机与容量建议说明）；`generated.ts` 重新生成。
- 删除从未生效的环境变量 `SANDBOX_MEMORY_LIMIT`、`SANDBOX_CPU_LIMIT`（`env.example` 中为 512m / 1.0，若让其生效会让照示例部署的环境资源减半）。
- 保持固定、不对外配置：断网、以非 root 用户运行、丢弃全部 Linux 能力、禁止提权。
- 同日删除另外四个从未被代码读取的环境变量：`SANDBOX_TIMEOUT`（真实超时由 Verifier 每次调用的参数和扫描器各自的时限决定，一个全局值对不上任何一处）、`SANDBOX_NETWORK_MODE`、`SANDBOX_CAP_DROP`（其 12 项清单比写死的 `ALL` 更宽松）、`SANDBOX_NO_NEW_PRIVILEGES`。`env.example` 与三份 compose 中同样不生效的 `SANDBOX_ENABLED`、`SANDBOX_NETWORK_DISABLED` 一并删除，`scripts/setup_security_tools.{sh,ps1}` 不再写入这些变量。运行行为不变。保留两个口子：需要放宽 120 秒上限时做成“沙箱命令超时上限”放进同一个页签；需要联网的准备阶段单独做一个带白名单的容器。

### 验证结果（2026-12-26）

- 与本次改动直接相关的测试（`test_verifier_sandbox.py`、`test_pipeline.py`、`test_tools.py`、`test_runtime.py`、`test_markdown_report.py`、`test_api_v2.py` 的两个同步用例、`tests/test_sandbox_resource_limits.py`、`tests/test_system_settings.py`、`tests/test_migration_029.py`、`tests/test_openapi_types.py`、`tests/test_ruff_ci.py`）：**240 passed**
- 后端全量 `pytest tests`（含 Docker 集成测试，三档状态调整后重跑）：**1525 passed, 6 skipped, 1 failed**。失败项 `tests/test_wave3_engine.py::test_osv_lockfile_identity_includes_all_dependency_coordinates` 来自工作区中另一批未提交的 `sast/normalizer.py` 改动（OSV 每个清单的信号上限），在干净的 `HEAD` 上通过，与本次改动无关。
- 新增用例：预期未命中不得确认、编造 `poc_output` 被拒、非法正则不执行、续跑后从对话历史恢复证据、沙箱工具时限、重试次数 1/2/3 次、三档状态映射（含人工决定保留）、迁移 029 的升级与精确降级、报告中的静态确认计数、限额校验/原子更新/损坏回退、限额从系统设置经 worker 与 `AuditPipelineConfig` 传到 `SandboxSpec`、前端沙箱页签的保存/校验/重置/后端报错展示、工作台三档分组与计数。
- 前端：`npm run type-check` 通过；`src/pages/AgentAudit` 与 `src/components/audit` **160 passed**，系统配置与本地化 **24 passed**；`vitest` 全量 592 passed, 4 failed（与后端全量同时运行时测得），失败项均与本次改动无关（`config.test.ts` 期望默认应用标识为 `deepaudit` 而本地 `.env` 为 `deepaudit`；`UserManagement` 两个用例与 `reportExport` 单独运行通过，属于高负载下的偶发）。
- Ruff：本次修改的文件无新增问题（`tool_protocol.py` 的 `UP046` 在 `HEAD` 上已存在）。
- 本地开发库已执行 `alembic upgrade head`（028 → 029）；库内 9 条发现均不在回填条件内，没有行被改动。
- 已知偶发（干净 `HEAD` 上同样出现，非本次引入）：`test_api_v2.py::test_worker_resumes_pipeline_once_and_materializes_each_write` 单独运行时偶发失败。
- 未改动：`eval/v2.py` 的基准评测输出仍把任何 `confirmed` 记为 `is_verified`，以保证历史基准结果可比。