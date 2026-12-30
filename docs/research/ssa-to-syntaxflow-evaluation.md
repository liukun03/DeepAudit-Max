# SSA.to / SyntaxFlow 规则库接入调研与评估

> 调研日期：2026-12-28  
> 评估对象：<https://ssa.to/#rules>、Yak SSA / SyntaxFlow、IRify 报告协议  
> 对照项目：DeepAudit v5.0.0（当前工作区）  
> 结论状态：桌面调研完成；尚未完成 Yak 引擎的离线实跑与误报率评测  
>
> **后续约束更新（2026-12-28）：最终方案不引入 Yak / SyntaxFlow 运行时，也不使用 `deep_joern` / `deep_codeql`，只保留 DeepAudit `standard` 标准引擎。据此，本报告关于“接入可选 SyntaxFlow 增强引擎”的章节仅保留为历史技术备选，不再是当前推荐；最终决策见第十节，Java 迁移实测结果见第十一节。**

## 一、执行摘要

**结论：有技术价值，但不是可以直接并入现有 SAST 管线的“现成规则包”。建议先做授权确认和离线 A/B 评测，再决定是否以“可选增强引擎”方式接入；不建议现在把 1,281 条规则整体设为默认。**

| 维度 | 判断 | 说明 |
| :--- | :--- | :--- |
| 检测价值 | **高** | 1,168 条非库规则中有 345 条 SSA 语义规则，集中在 Java、Go、PHP、Python、TypeScript、C# 等 DeepAudit 已支持的语言；还带有大量描述、修复建议和正反例样例。 |
| 与现有能力的互补 | **中高** | 当前已有 Opengrep/Semgrep、Bandit、Gosec、C/C++ 工具、Tree-sitter、LSP、Joern、CodeQL。SyntaxFlow 的增量价值主要是**额外的 SSA 查询视角、框架/库知识、可复用 lib 与测试样例**，不是“从无到有”的静态扫描能力。 |
| 技术接入成本 | **中高** | 规则是 `.sf`/SyntaxFlow，不是 Semgrep YAML；必须引入 Yak SSA 编译器与 SyntaxFlow 执行器，处理多语言编译、输出归一化、资源隔离和数据流路径建模。 |
| 数据模型适配 | **中** | IRify JSON 提供 CWE、风险类型、修复建议和 `data_flow_paths`；DeepAudit 当前 `SastSignal`/`AuditSastSignal` 只持久化基础位置与告警字段，直接接只能先拿到“精简信号”。 |
| 许可与合规 | **高风险，上线阻断项** | `ssa.to` 和 `syntaxflow` 仓库未见明确许可证；规则 JSON 未带许可声明；官网明确写“SyntaxFlow 技术目前仅供技术交流使用，商业使用及授权二次开发请联系 Yak Project”；Yaklang 主仓为 AGPL-3.0。商业/闭源/SaaS 分发前必须取得书面授权。 |
| 版本与运维 | **中高风险** | 规则目录是 `/latest` 滚动发布，且已观察到版本标识不一致；应内部镜像并固定快照，不能在任务运行时联网同步。 |
| 综合建议 | **条件性 Go：先 PoC，不直接 GA** | 授权通过后，以 97 条高分非库 SSA 规则为第一批，接入可选沙箱镜像与 Baseline 信号池；用 A/B 数据证明新增 TP 和成本后再扩大。 |

最重要的三个动作：

1. **先找 Yak Project 拿书面授权结论**：引擎商业使用/二次开发、规则目录（含规则源码、描述、修复建议、测试样例）的复制与再分发、SaaS 服务、修改后规则归属、商标与版本支持。
2. **授权未明确前只做内部、离线、非产品化评测**，不要把规则 JSON 或 `.sf` 源码打进镜像、仓库发行物或对外服务。
3. **不要直接做“规则导入”**。先写独立的 SyntaxFlow 适配器与归一化器，用 IRify JSON 保留数据流路径和元数据；现有 `AuditRule` 是 LLM 提示词规则，不适合承载可执行 `.sf`。

---

## 二、调研范围与证据边界

### 2.1 外部对象

- SSA.to 规则库与官方文档：<https://ssa.to/>、`/docs/cli/scan`、`/syntaxflow-guide/rule-intro`、`/docs/intro`。
- 官方规则快照：<https://aliyun-oss.yaklang.com/yak/latest/syntaxflow-meta.json>。本次拉取的 `version` 为 `dev/2026-12-16-bb8a4290`。
- 官方版本指针：<https://aliyun-oss.yaklang.com/yak/latest/version.txt>。本次读取为 `1.4.10-beta1`。
- IRify 报告 JSON Schema：Yaklang 仓库 `common/yak/ssaapi/sfreport/irify_report_schema.json`。
- GitHub 仓库元数据：`yaklang/ssa.to`（无 license 字段）、`yaklang/syntaxflow`（无 license 字段）、`yaklang/yaklang`（AGPL-3.0）。
- GitHub Releases：调研时 Release API 返回的最新二进制为 `1.4.9-beta11`；Linux amd64 slim 包约 164.6 MB。

### 2.2 项目内证据

- Baseline 通过 `BaselineSastRunner` 并行调度 Opengrep/Semgrep、Bandit、Gosec、Cppcheck、PHPStan、Gitleaks、OSV 等：`backend/app/services/audit_engine/sast/runner.py:20-50`、`:370-440`。
- SAST 报告统一归一化为 `SastSignal`：`backend/app/services/audit_engine/sast/normalizer.py:347-424`。
- `SastSignal` 与持久化模型的字段较精简：`backend/app/services/audit_engine/blackboard/models.py:72-87`、`backend/app/models/agent_task.py:887-909`。
- 现有自定义规则工具只支持 `ast_grep` 与 `semgrep`：`backend/app/services/audit_engine/tools/rules.py:45-56`、`:94-150`。
- 现有 `AuditRule` 保存的是提示词、修复建议和参考链接，不是可执行扫描规则：`backend/app/models/audit_rule.py:49-87`。
- 沙箱默认 1 GiB 内存、2 CPU、256 PID、`network_mode=none`：`backend/app/services/audit_engine/sandbox/models.py:28-36`。
- 标准档扫描单工具超时 120 秒、输出上限 64 MiB：`backend/app/services/audit_engine/sast/runner.py:20-27`。
- 当前 Language Layer A 的 `EXTENSIONS` 不含 Scala、Lua、Bash；但包含 Java、Go、Python、PHP、C/C++、C#、JS/TS、Kotlin、Ruby、Rust：`backend/app/services/audit_engine/intelligence/languages.py:19-34`。
- README 已有 Java OWASP Benchmark 274 例的端到端基线：TPR 93.0%、FPR 0.0%（`README_CN.md:181-202`）。这提高了新引擎的准入门槛：必须证明**新增价值**，而不是重复已有检测。

### 2.3 证据边界

本次完成了官方目录全量统计、规则结构抽样、官方 CLI/输出协议/许可文本核对以及 DeepAudit 代码级适配分析；**未完成 Yak 二进制的端到端实跑**。因此，本报告对“是否有价值”的结论是明确的条件性判断；真正的 Go/No-Go 应以第七节的离线评测结果为准，尤其是峰值内存、单语言耗时和误报增量。

---

## 三、规则库盘点

### 3.1 总量与可执行性

对 `syntaxflow-meta.json` 的 `rules` 数组统计：

| 指标 | 数量 | 说明 |
| :--- | ---: | :--- |
| 数组原始条目 | 1,282 | 其中有 1 条 `null`，接入解析必须做 schema 校验与容错 |
| 有效规则 | 1,281 | `sha256` 与规则名均唯一 |
| 非库规则（可产生告警） | 1,168 | 真正用于扫描和告警的主体 |
| 库规则（`is_lib=true`） | 113 | 供其他规则复用的 source/sink/sanitizer/框架逻辑，不应直接显示为漏洞 |
| SCA 规则 | 17 | 基本是特定 Java 依赖/版本的定向检测；现有 OSV-Scanner 更适合做通用 SCA，优先级低 |

### 3.2 执行模式：语义规则是核心，但只占约三成

规则头部的 `mode` 统计：

| 模式 | 全部规则 | 非库规则 | 含义 | 对 DeepAudit 的价值 |
| :--- | ---: | ---: | :--- | :--- |
| `ssa` | 458 | 345 | 将源码编译为 SSA IR，再做调用、数据流、过滤等语义匹配 | **最高**，能补充 Opengrep 纯语法/局部 taint 与 LLM 推理之间的确定性证据 |
| `struct` | 264 | 264 | 结构化语法匹配 | **中**，与 ast-grep/Opengrep 重叠较多，适合做框架和冷门语法补位 |
| `source` | 559 | 559 | 源文件正则/模式匹配 | **低到中**，规则量最大但技术壁垒最低，噪声和重复风险最高 |

非库规则中还有 233 条语言标记为 `general`，全部为 `source` 模式；Rust 的 55 条中 52 条为 `source`，C++ 的 51 条中 50 条为 `source`。因此不能把“1,281 条规则”理解为“1,281 条深度语义规则”。

### 3.3 语言分布

下表按规则库 `language` 字段统计；`SSA` 列为非库规则中的 SSA 模式数量。

| 语言 | 总规则 | 非库规则 | SSA | Source | Struct | 判断 |
| :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| Java | 269 | 241 | 111 | 22 | 108 | 第一优先；与现有 Java 基准覆盖高度相关 |
| General | 233 | 233 | 0 | 233 | 0 | 作为补充情报，不建议首批全开 |
| Go | 124 | 90 | 55 | 15 | 20 | 第一优先；SSA 占比高 |
| Python | 92 | 74 | 27 | 27 | 20 | 第一优先 |
| PHP | 83 | 70 | 33 | 20 | 17 | 第一优先，覆盖 ThinkPHP 等生态 |
| C# | 78 | 69 | 10 | 26 | 33 | 有条件优先；结构化规则多于 SSA |
| Scala | 74 | 74 | 31 | 43 | 0 | 中期机会；项目当前索引层未纳入 Scala |
| TypeScript | 74 | 69 | 26 | 23 | 20 | 第一优先 |
| Rust | 55 | 55 | 0 | 52 | 3 | 低优先；与现有 Opengrep/rust 规则重叠，主要是 source |
| C++ | 51 | 51 | 0 | 50 | 1 | 低优先；与现有 C/C++ 工具重叠 |
| C | 50 | 44 | 17 | 19 | 8 | 补充 |
| Bash | 48 | 48 | 35 | 4 | 9 | 可作为 CI/脚本专项；项目当前索引层未纳入 Bash |
| Lua | 40 | 40 | 0 | 15 | 25 | 仅在明确需要 Lua 项目时启用 |
| 其他 | 10 | 10 | 0 | 10 | 0 | Ruby/Solidity/Terraform/Dockerfile/Kubernetes/Kotlin/Swift 的单点规则，暂不纳入 |

### 3.4 质量与可用资产

1,168 条非库规则的字段覆盖情况：

- `title`、`level`、`rule_id`、`risk` 全部存在；`title_zh` 1,160 条；`type` 1,145 条；`desc` 1,161 条；`solution` 1,164 条；`reference` 558 条；`cwe` 449 条（451 个标签，101 个不同 CWE）。
- 1,167 条带 `file://` 正例声明，1,168 条带 `safefile://` 负例声明。大部分规则把正反例直接内嵌在规则描述中，可抽取为回归/夹具测试。
- 高风险类别集中在 DeepAudit 当前 OWASP Top 10 能力范围内：路径遍历、SQL 注入、命令注入、硬编码凭证、信息泄露、SSRF、XXE、反序列化、证书校验、弱加密/弱哈希、XSS 等。
- 典型高价值示例包括：Java Log4j JNDI、Jackson 默认类型、ObjectInputStream、SnakeYAML、FreeMarker 模板注入；Go `exec.Command` 命令注入及 ent/Pop SQL 注入；Python Flask/Jinja2 SSTI；PHP ThinkPHP 参数与危险函数；Node/TypeScript 代码注入和 Electron 配置；Spring Actuator 未授权访问等。

这些内容对 DeepAudit 的**价值不只是“多一个扫描器”**：规则名称、风险类型、CWE、修复建议、正反例，可用于 rules catalog UI、Hunter 的候选生成、Verifier 的上下文核对以及评测语料扩充。前提仍是授权允许使用与再分发。

### 3.5 `score` 不能当作准确率

非库规则的 `score` 范围为 2.5–9.8，中位数 7.5；`>=8` 有 206 条，`>=9` 有 64 条。官方页面只把它显示为“评分”，未见可复现的基准数据、样本规模、FPR 或评分公式。因此：

- 可把 `score` 用作**试跑抽样/排序信号**，不能作为生产置信度。
- 首批建议选“非库 + `mode=ssa` + `score>=8`”，共 **97 条**；它们覆盖 Java 27、PHP 14、TypeScript 14、Bash 13、Go 11、Python 7、C 6、C# 3、Scala 2。若评测有效，再扩到全部 345 条非库 SSA 规则。

---

## 四、对 DeepAudit 的实际价值判断

### 4.1 正面价值

**1. 与现有 Baseline → 信号池 → Agent 分诊链路天然对齐。**

DeepAudit 的核心流程是：Baseline 产生确定性信号 → Slicer 将信号聚合成切片 → Hunter 做源码与证据分诊 → Critic/Verifier 独立复核 → 报告。SyntaxFlow 的结果可以像 Semgrep/Joern 一样归一化为 `SastSignal`，由现有切片、HardGate 与 Verifier 消化。这是最自然的接入点。

**2. 补充“语义证据”而不是替代 LLM。**

SSA 规则输出的是可定位、可复现的代码证据；DeepAudit 的 Agent 层的长处是跨文件理解、业务上下文和误报解释。两者组合的价值大于单独使用：

- 规则提供命中位置与数据流路径，降低 Hunter 的漏检概率；
- Agent 根据项目实际鉴权、净化逻辑和入口可控性判断是否真实漏洞；
- 报告保留“规则命中 + Agent 证据链”的双重来源。

**3. 框架/库知识比通用规则更有价值。**

Java/Go/Python/PHP 中与 Spring、Gin、ent/GORM、Flask/Jinja、ThinkPHP 等框架相关的规则，能够补充通用 Semgrep 规则对框架调用链覆盖不足的部分。内部 Benchmark 应专门测这些规则在真实项目上的新增 TP，而不是只测规则库自带的正反例。

**4. 元数据与测试夹具可直接变成评测资产。**

正反例、中文描述、修复建议和 CWE 可以用于规则目录展示、误报复核模板与回归测试。这是该规则库相对纯 Scanner 的额外资产，但需先明确许可边界。

### 4.2 价值有限或需要降级的部分

- **Source 模式重复度高**：559 条 source 规则本质上是文本/正则；DeepAudit 已有 Opengrep、ast-grep、ripgrep，且当前 semgrep-rules 快照本身就包含大量安全规则。先跳过 source 模式，避免用低价值告警增加 LLM 分诊成本。
- **SCA 不适合作为主能力**：17 条 SCA 多为特定 Java 依赖版本的点状检测；现有 OSV-Scanner 的锁文件、离线漏洞库、生态覆盖更系统。
- **库规则不是告警**：113 条 `is_lib` 规则只能由引擎加载并被其他规则引用；若误导入为任务规则，会产生大量无意义告警。
- **Java 已有强基线**：README 的 274 例 OWASP Benchmark 结果是 TPR 93.0%、FPR 0.0%（端到端、非纯扫描器）。因此 SyntaxFlow 在 Java 上的验收重点应是**补回遗漏类别与跨库场景**，如 Log4j、Jackson、SnakeYAML、FreeMarker、Actuator 等，而不是重复覆盖基础 SQLi/XSS。
- **C/C++/Rust 增量有限**：C/C++/Rust 规则大多为 source 模式，和现有 Cppcheck、Flawfinder、Opengrep 0xdea 规则存在明显重叠。
- **项目缺少部分语言索引**：Scala、Lua、Bash 当前不在 Layer A `EXTENSIONS` 中。若未来把它们的规则纳入默认，需要补充语言识别、索引和沙箱工具，接入成本高于规则数量表面显示的价值。

### 4.3 与现有引擎的关系

| 能力 | 当前实现 | SyntaxFlow 的增量 | 结论 |
| :--- | :--- | :--- | :--- |
| 正则/语法模式 | Opengrep + semgrep-rules、ast-grep、Bandit、Gosec、Cppcheck、PHPStan | 额外框架知识、部分冷门语言 | 中等增量，优先选高价值 struct，不全量导入 |
| 跨文件数据流 | Opengrep interfile、可选 Joern CPG、CodeQL | 统一 SSA IR + SyntaxFlow 查询表达式 | 有增量，但必须先证明与 Opengrep/Joern 不重复 |
| 语义导航 | Tree-sitter 索引、调用图、LSP | SSA 编译视角与规则化查询 | 互补；可与 Agent 工具结合 |
| 漏洞知识/修复文案 | 现有 Prompt 规则、LLM | 1,168 条规则描述、风险类型、修复建议、正反例 | 对 UI 与评测有价值，受许可约束 |
| SCA | OSV-Scanner 离线数据库 | 17 条定向 Java 规则 | 低，暂不纳入第一批 |

---

## 五、许可、版本与运行风险

### 5.1 许可与商业授权（P0 阻断项）

已核实事实：

- `yaklang/ssa.to` 在 GitHub API 中 `license=null`；`yaklang/syntaxflow` 同样无 license 字段。
- `syntaxflow-meta.json` 只有 `rules`、`version` 和规则级字段，没有许可证、版权或使用限制说明。
- SSA.to 官网明确声明：“SyntaxFlow 技术目前仅供技术交流使用。IRify 商业使用及授权二次开发，请联系 Yak Project。”文档导读同样重复该说明，并指向社区/咨询表单。
- `yaklang/yaklang` 主仓使用 AGPL-3.0。AGPL 与“仅供技术交流/商业授权”的关系、规则目录是否独立受版权保护、通过 CLI 在独立沙箱进程调用是否构成衍生作品，均不能仅凭仓库 LICENSE 自行判断。
- DeepAudit 自身仓库是 AGPL-3.0，但 README 同时提到闭源版本和商业形态；若以闭源、商业 SaaS 或对外发行方式集成，必须按商业场景评估，而不能只看开源许可证。

**建议的合规底线：**

1. 在把任何规则源码、描述、修复建议、测试样例或 Yak 二进制打包进产品/镜像之前，取得 Yak Project 的书面确认，明确：商业使用、SaaS、二次开发、再分发、修改、缓存副本、版本更新、衍生规则归属、支持周期。
2. 授权未明确前，规则目录只做内部调研，不提交到仓库运行路径，不作为产品卖点，不向客户提供“内置 SyntaxFlow”能力。
3. 若商业授权不可得，可退化为“方法借鉴”：由团队基于公开思想自行编写规则，使用自有正反例和基准集独立实现；但仍应避免逐字复制规则文本/代码。

### 5.2 技术形态不是“导入即用”

- 规则执行依赖 **Yak SSA 编译器 + SyntaxFlow VM**；不是 Semgrep/Opengrep YAML，也不是 SARIF 规则。直接把 JSON 中的 `code` 放进现有 `AuditRule.custom_prompt` 或 Semgrep 配置不会生效。
- 官方 CLI 契约大致为：

  ```bash
  yak code-scan \
    -t ./project \
    -l java \
    --sf ./rules/ \
    --format irify-full \
    --with-dataflow-path \
    --memory \
    --exclude-file "**/vendor/**,**/tests/**" \
    -o /work/result
  ```

  说明：`--with-file-content` 只在需要完整源码归档时启用；日常 Baseline 不应带回完整仓库内容，避免 64 MiB 输出限制和敏感信息扩散。
- 官方也提供 `yak ssa-compile` / `yak ssa-query` / `yak ssa-program` / `yak ssa-remove`。但 Agent on-demand 模式属于第二阶段，首期应先用一次性 `code-scan --memory` 做 Baseline。
- Yak 发行包并非轻量 Python 依赖：调研时 Linux amd64 slim 约 164.6 MB；容器构建、启动时间和内存占用必须在 1 GiB 默认沙箱中实测。若不满足，需提高可选镜像资源、设为独立 profile，或在后端限制并发。
- 现有 `BaselineSastRunner` 的 `SAST_ENGINES` 只有 `semgrep`/`opengrep`（`runner.py:27`），且 CPU/并发槽固定为 2、单 SAST 工具默认 1 slot（`runner.py:20-26`）。SyntaxFlow 不应未经压测就与 Opengrep 并发争抢 2 CPU/1 GiB。

### 5.3 版本漂移与供应链

本次观察到：

- 规则 JSON 的 `version` 为 `dev/2026-12-16-bb8a4290`；
- `/latest/version.txt` 返回 `1.4.10-beta1`；
- GitHub Releases 最新返回的二进制为 `1.4.9-beta11`；
- 尝试访问 `/yak/1.4.10-beta1/syntaxflow-meta.json` 返回 404，官方前端代码会回退到 `/latest/syntaxflow-meta.json`。

这说明“版本号”“规则快照”“二进制发行版”之间没有形成可复现的强绑定。生产中不应在任务运行时调用 `yak sync-rule` 或拉取 `/latest`，而应：

1. 在 CI 构建阶段下载指定快照和指定 Yak 二进制，校验 SHA256；
2. 将规则目录随镜像打包到 `/opt/rules/syntaxflow/`；
3. 在镜像内保存 `catalog-version.json`（源 URL、下载时间、catalog SHA256、规则级 SHA256、Yak 版本）；
4. 扫描时只读本地规则，容器保持 `network_mode=none`；
5. 规则升级走独立 PR、回归测试和灰度发布，不做后台静默更新。

### 5.4 规则执行安全

SyntaxFlow 文档包含 NativeCall、SCA、文件内容筛选等能力。即使沙箱默认断网，用户或第三方规则仍可能带来资源消耗、异常输出、路径越界或能力滥用风险。建议：

- 只运行经过签名/哈希校验的产品内置规则或白名单规则；
- 第一阶段不接受用户上传任意 `.sf`，不暴露 NativeCall/SCA 等扩展能力；
- 限制单次扫描 CPU、内存、时长、输出大小和并发；
- 解析 IRify JSON 时对 `code_fragment`、`data_flow_paths`、`File.content` 做字段白名单和长度截断；
- 保留 yak 诊断日志但不能把规则输出直接拼接进报告 HTML。

---

## 六、推荐接入方案

### 6.1 方案比较

| 方案 | 内容 | 成本 | 风险 | 建议 |
| :--- | :--- | ---: | ---: | :--- |
| A. 纯离线调研/评测 | 不进入产品代码；外部脚本下载、编译、扫描、算指标 | 低 | 低 | **立即做（授权前提）** |
| B. 可选 Baseline 适配器 | 专用可选镜像 + `BaselineSastRunner` 调用 + IRify 归一化 + feature flag | 中 | 中 | **授权通过且 A/B 达标后做，推荐主路径** |
| C. Agent 按需查询工具 | 新增 `run_syntaxflow_rule` / `ssa_query` 工具，让 Hunter 针对切片复查 | 中高 | 中 | B 稳定后再做，作为变体扩查能力 |
| D. 把规则改写成 Semgrep/ast-grep | 不引入 Yak；人工翻译少量规则 | 中 | 许可+语义损失 | **不推荐批量做**；仅对少量高价值规则独立重写，且需授权与独立验证 |
| E. 导入现有 `AuditRule` | 把 `.sf`/描述塞入普通审计规则表 | 低 | 高 | **不推荐**；现有表是 Prompt 规则，不是静态执行器 |

### 6.2 推荐目标架构（方案 B）

```text
任务沙箱镜像（可选，预装 Yak + 固定规则快照）
              │
              ▼
BaselineSastRunner
   ├─ 现有 Opengrep/Semgrep + Bandit/...（不变）
   └─ syntaxflow 扫描（仅当 feature flag 开启）
              │
              ▼
IRify / SARIF 输出
              │
              ▼
normalizer.normalize_irify()
  ├─ 风险定位 → SastSignal 基础字段
  ├─ CWE/风险类型 → cwe_id / metadata
  └─ data_flow_paths → 精简后的证据路径（可选）
              │
              ▼
现有去重/切片/Hunter/Critic/Verifier/报告
```

**关键实现点：**

1. **镜像隔离**：首先增加独立可选镜像/构建参数（例如 `--with-syntaxflow` 或 `Dockerfile.syntaxflow`），不要直接把 Yak 打进所有任务的默认 base。等评测证明收益和性能后，再决定是否合并到 base。
2. **规则快照**：把 `syntaxflow-meta.json` 转成引擎可接受的 `.sf` 文件目录；只打包白名单规则。构建时 validate JSON、过滤 `null`、剔除 `is_lib` 作为独立任务规则、校验每个 `sha256`。
3. **扫描器适配**：在 `BaselineSastRunner` 新增专用 `syntaxflow` 工具，按检测到的语言映射（`golang→go` 等），用单任务 slot 运行；先串行或限制为 1 并发，记录 `tools_executed/tools_skipped/errors/tool_stats.duration_ms`，与现有扫描器保持统一可观测性。
4. **输出归一化**：优先消费 IRify JSON（`--format irify` + `--with-dataflow-path`）；SARIF 只适合最小化和兼容外部平台。不要默认使用 `irify-full`（会携带完整文件内容）。
5. **去重与来源保留**：现有 `deduplicate_signals` 会按文件/CWE/行区间合并跨工具信号，并把来源写入 message（`normalizer.py:422-485`）。接入时必须确认 `winner` 选择不会把 SyntaxFlow 的 `data_flow_paths` 丢掉；建议在合并时保留所有工具来源和最佳路径。
6. **数据模型扩展**：MVP 可先只写基础 `SastSignal` 字段；P1 在 `SastSignal`、`AuditSastSignal.raw_metadata`、API response 和前端 `SignalsPanel` 增加可选元数据。建议不要将任意大 JSON 全塞进 `raw_metadata`，应限制路径节点数、单节点字符数、保存哈希。

### 6.3 IRify 字段映射建议

IRify Schema 的顶层包括 `Rules[]`、`Risks{}`、`File[]`；`Risks` 的每个对象包含 `rule_name`、`severity`、`risk_type`、`cwe[]`、`code_source_url`、`line`、`code_range`、`code_fragment`、`function_name`、`solution`、`data_flow_paths[]`。

| IRify 字段 | DeepAudit 目标 | 规则 |
| :--- | :--- | :--- |
| `Risks[].rule_name` | `SastSignal.rule_id` | 做长度截断和家族归一化 |
| `Risks[].severity` | `severity` | `middle → medium`；`info/low/high/critical` 直通 |
| `Risks[].cwe` | `cwe_id` | 取第一个标准 `CWE-*`；全量保存到 metadata |
| `Risks[].code_source_url` | `file_path` | 去掉 `/programName(...)/` 前缀，统一 POSIX 相对路径；拒绝 `..`/绝对路径逃逸 |
| `Risks[].line` / `code_range` | `line_start/line_end` | 解析失败时回退 `line`，并做边界校验 |
| `Risks[].code_fragment` / `File.content` | `snippet` | 仅截取命中片段，禁止默认持久化完整文件 |
| `Risks[].risk_type` | metadata `risk_type` | 供 UI/Agent 分类 |
| `Risks[].solution` / `title` | metadata `solution/title` | 长度截断，报告展示时转义 |
| `Risks[].data_flow_paths[]` | metadata 或独立 artifact | 建议最多 3 条路径、每条 50 个节点；节点保留文件/行/IR 摘要，不保留无限源码 |
| `Rules[].rule_name` 对应规则元数据 | metadata `rule_title/cwe/solution` | 可用规则目录回填，避免扫描报告重复存大文本 |

### 6.4 与现有 `AuditRule` 的边界

现有 `AuditRule` 表（`backend/app/models/audit_rule.py:49-87`）适合保存 OWASP 审计条目、提示词和修复建议。不要将可执行 `.sf` 塞进 `custom_prompt`。推荐二选一：

- **轻量方案**：SyntaxFlow 规则只作为镜像内只读目录 + 配置文件，UI 先只显示任务统计与信号来源；
- **完整方案**：新增 `SastRuleDefinition` / `SastRulePack` 表，字段至少包含 `engine`、`language`、`mode(source/ssa/struct)`、`rule_id`、`code_hash`、`rule_content`、`metadata_json`、`source_version`、`license`、`enabled`、`tier`，并与 `AuditRule` 解耦。

### 6.5 第二阶段：Agent on-demand 工具

在 Baseline 稳定后，可按现有 `CustomRuleRunner` 模式增加：

- `engine= syntaxflow` 的专用 runner，而不是把 `.sf` 塞进 `Literal["ast_grep","semgrep"]`（`tools/rules.py:45-48`）；
- 工具名建议 `run_syntaxflow_rule` 或 `ssa_query`，输入为白名单规则 ID，而不是任意用户代码；
- 先 `ssa_compile` 一次，再多次 `ssa_query`，复用 task-local Program；或直接按切片运行选定规则；
- 返回的候选信号进入同一 blackboard，仍须经过 HardGate/Critic/Verifier，不能绕过现有证据链直接成为最终 finding。

---

## 七、评测与验收方案

### 7.1 三组 A/B/C 对照

在授权允许的隔离环境里，用同一代码快照、同一排除规则、同一超时/资源上限，分别跑：

- **A：现有基线**：当前 Opengrep/Semgrep + Bandit/Gosec 等。
- **B：SyntaxFlow 单独**：非库 + `mode=ssa`（先 97 条高分行，再 345 条）。
- **C：A + B**：不改变 Agent 逻辑，仅增加语法流信号。

先做纯扫描器指标，再做端到端 Agent 指标。端到端评测应使用固定模型、固定预算和缓存设置，否则无法归因。

### 7.2 数据集

1. **现有 `backend/eval` 套件**：验证不是空谈，能直接接入现有 runner/scorer。
2. **OWASP BenchmarkJava v1.2 全量 2,740 例**：Java 语义规则与现有 274 例基线的扩展验证。
3. **CWE-Bench-Java**（项目 `eval/suites/registry.py` 已支持读取本地准备数据）：真实多文件 Java 仓库，验证 `spring/Jackson/SnakeYAML/Actuator` 等规则。
4. **OpenSSF CVE / A.S.E**（同样已有 loader）：漏洞与修复配对样本，重点看修复后是否静默。
5. **内部真实仓库 10–20 个**：优先 Java/Go/PHP/Python/TypeScript，各语言至少 2 个；必须包含测试、vendor、生成代码和框架项目，测噪声与资源。

### 7.3 指标

扫描器层：

- TP/FP/FN、Precision/Recall/F1、每千文件告警数、跨工具新增 TP、与 A 的重叠率；
- 正例修复后仍告警的比例（patched FP）；
- 各规则失败/超时率、规则级成功率；
- 单仓库耗时 p50/p95、峰值 RSS、输出文件大小、CPU 时间；
- 端到端：新增 token/成本、Critic 拦截率、最终确认 TP 的边际成本。

### 7.4 建议的 Go/No-Go 门槛

以下阈值是建议值，需在 PoC 前由产品和研发共同确认：

| 门槛 | 建议值 |
| :--- | :--- |
| 授权 | 获得覆盖商业使用/再分发/二次开发/规则元数据的书面确认；否则 No-Go |
| 功能正确 | 97 条首批规则中，规则自带正例命中率 >= 90%，负例误报率可解释且不高于 Semgrep 同类规则 |
| 增量价值 | 相对 A，C 在目标语言上的唯一新增 TP >= 10 个/每 100 个新增信号，或 Recall 提升 >= 3 个百分点；端到端 FPR 增量 <= 1 个百分点 |
| 稳定性 | 规则/任务失败率 <= 1%；单仓库不因 SyntaxFlow 触发整体任务失败 |
| 性能 | 在目标仓库集上 p95 总耗时增量 <= 25%；若不满足，只能作为低优先级/离线增强，不默认开启 |
| 成本 | 每个最终确认的新增 TP 的额外模型/调用成本可量化，且不高于当前目标的 1.5 倍 |
| 可复现性 | 镜像固定 Yak 版本、catalog SHA256、规则 SHA256；断网运行通过 |

### 7.5 粗估工作量

以下为工程估算，不含法务与版权结论等待时间：

| 阶段 | 工作 | 粗估 |
| :--- | :--- | ---: |
| P0 授权与合规 | 书面授权确认、规则元数据使用边界、威胁模型 | 法务/商务周期，无法按开发工时估计 |
| P1 离线 PoC | 固定 Yak 镜像、快照校验、97 条 SSA 规则、IRify 解析、A/B/C 指标脚本 | 约 5–8 人日（假设二进制可在目标 Linux/沙箱运行） |
| P2 可选 Baseline 适配 | 配置开关、BaselineSastRunner 集成、归一化、缓存、日志、回归测试 | 约 8–12 人日 |
| P3 产品化 | 数据模型/API/UI 元数据、路径展示、规则更新流程、灰度与运维 | 约 10–18 人日 |
| 合计 | P1–P3 | **约 23–38 人日**，另加评测机器与法务周期 |

---

## 八、风险清单与缓解措施

| 风险 | 级别 | 影响 | 缓解 |
| :--- | :---: | :--- | :--- |
| 商业/再分发许可不明确 | **P0** | 无法对外发行、可能导致合规/知识产权争议 | 先取得书面授权；未授权前只做内部评测，不打包、不对外服务 |
| 全量 1,281 条误报与重复告警 | 高 | 切片变多、LLM 成本上升、报告噪声 | 先 97 条 SSA；过滤 source/general/SCA；按规则级 TP/FP 灰度 |
| Yak 在 1 GiB 沙箱内 OOM/timeout | 高 | 任务失败或耗时不可控 | 独立镜像与资源限额；先压测；限并发；支持超时/跳过与错误隔离 |
| 版本漂移与不可复现 | 中高 | 同一任务结果不稳定 | 固定 binary + snapshot + SHA256；禁止运行时同步；镜像内离线 |
| 外部规则执行不受控 | 中高 | 沙箱资源滥用、信息泄露、路径问题 | 仅白名单规则；禁止用户任意 `.sf`；限制输出/路径；解析 schema 白名单 |
| 与现有引擎重复告警 | 中 | 成本增加但无新增 TP | 以 CWE/路径/行号去重；做 A/B 重叠矩阵；只保留增量规则 |
| 输出字段丢失数据流价值 | 中 | 只能得到“多一条告警” | 使用 IRify JSON；扩展 `SastSignal`/API；保留精简 `data_flow_paths` |
| 语言索引不匹配 | 中 | Scala/Lua/Bash 无法进入切片 | 首批只选当前 Layer A 已支持语言；新语言单独立项 |
| 规则质量评分缺乏实证 | 中 | 高分规则可能噪声大 | 不把 `score` 当置信度；建立规则级评测与黑名单 |

---

## 九、最终建议

### 立即做（Next 1）

1. 由产品/法务联系 Yak Project，获取可留档的书面授权答复，优先确认商业使用、SaaS、规则元数据再分发和二次开发四项。
2. 在内部准备 97 条“非库 + SSA + score>=8”规则快照，建立固定 benchmark manifest；不把规则或 Yak 二进制打进生产镜像。

### 授权与 PoC 通过后做（Next 2）

1. 新建可选 `syntaxflow` 镜像/profile，固定 Yak 版本与规则快照。
2. 在 `BaselineSastRunner` 增加 `syntaxflow` 工具，以 IRify JSON 归一化后写入现有 `SastSignal` 信号池。
3. 为 `SastSignal`/`AuditSastSignal` 增加可选元数据字段，保留 CWE、risk_type、修复建议与精简数据流路径。
4. 用 A/B/C 和三套指标完成 Go/No-Go；达标后再扩到 345 条非库 SSA 规则，最后才考虑 struct/source 模式。

### 不推荐立即做

- 全量导入 1,281 条规则并默认开启；
- 把 SyntaxFlow 源码放进 `AuditRule.custom_prompt`；
- 在默认 1 GiB 沙箱内不加压测地与 Opengrep 并发运行；
- 让普通用户上传任意 `.sf` 或直接执行 NativeCall；
- 在授权未确认前对外宣传“内置 SyntaxFlow/IRify 规则库”。

---

## 参考来源

### 官方资料

- SSA.to 首页与规则浏览器：<https://ssa.to/#rules>
- SSA.to 文档导读与授权说明：<https://ssa.to/docs/intro>
- SSA.to CLI 扫描与输出：<https://ssa.to/docs/cli/scan>
- SSA.to CLI 总览：<https://ssa.to/docs/cli/overview>
- SSA.to CLI Program 管理：<https://ssa.to/docs/cli/other_commands>
- SSA.to AI Agent Skill/MCP 说明：<https://ssa.to/docs/cli/skill>
- SyntaxFlow 规则结构：<https://ssa.to/syntaxflow-guide/rule-intro>
- SyntaxFlow 快速开始：<https://ssa.to/syntaxflow-guide/quick-start>
- 最新版本指针：<https://aliyun-oss.yaklang.com/yak/latest/version.txt>
- 最新规则 JSON：<https://aliyun-oss.yaklang.com/yak/latest/syntaxflow-meta.json>
- IRify 报告 Schema：<https://github.com/yaklang/yaklang/blob/main/common/yak/ssaapi/sfreport/irify_report_schema.json>
- Yaklang 仓库：<https://github.com/yaklang/yaklang>
- SSA.to 仓库：<https://github.com/yaklang/ssa.to>
- SyntaxFlow 仓库：<https://github.com/yaklang/syntaxflow>
- Yaklang Releases：<https://github.com/yaklang/yaklang/releases>

### 项目内代码与文档

- `README_CN.md:181-202`：现有 OWASP Benchmark 基线
- `docs/AGENT_AUDIT_ARCHITECTURE.md:5-32`：两层代码智能、六阶段、工具与黑板
- `backend/app/services/audit_engine/sast/runner.py:20-50,132-151,370-440`：Baseline 扫描器盘点
- `backend/app/services/audit_engine/sast/normalizer.py:347-485`：SARIF 归一化与去重
- `backend/app/services/audit_engine/blackboard/models.py:72-87`：SastSignal 字段
- `backend/app/models/agent_task.py:887-909`：SastSignal 持久化
- `backend/app/services/audit_engine/tools/rules.py:45-150`：现有 CustomRule 工具边界
- `backend/app/models/audit_rule.py:49-87`：现有 AuditRule 是 Prompt 规则
- `backend/app/services/audit_engine/sandbox/models.py:28-36`：沙箱资源与断网默认值
- `backend/app/services/audit_engine/intelligence/languages.py:19-34`：当前 Layer A 语言范围
- `backend/eval/suites/registry.py`：现有外部评测集 loader

---

## 十、约束更新后的最终决策：仅使用标准引擎

后续产品约束进一步明确为：

- 不引入 Yak / SyntaxFlow 运行时；
- 不新增第二套规则语言、镜像 profile 或分析引擎；
- 后期不使用 `deep_joern` / `deep_codeql`；
- 只保留 DeepAudit `standard` 引擎，即现有 `BaselineSastRunner` 中的 Opengrep/Semgrep、Bandit、Gosec、Cppcheck、PHPStan、Gitleaks、OSV，加上 Tree-sitter 索引、调用图、LSP、FTS 与多 Agent 审计流程。

### 10.1 重新给出的结论

| 事项 | 结论 |
| :--- | :--- |
| 接入 SyntaxFlow / Yak 作为第二分析引擎 | **No-Go** |
| 依赖 Joern / CodeQL 补深层 SSA/跨文件能力 | **No-Go（当前约束）** |
| 把完整 1,281 条规则作为标准引擎能力引入 | **No-Go** |
| 从规则库筛选少量规则迁入 Opengrep/Semgrep/ast-grep | **Go** |
| 将框架检查、CWE、修复建议、误报边界沉淀为 `AuditRule` / Agent Prompt | **Go** |
| 将规则自带正反例接入现有评测与回归测试 | **Go** |

### 10.2 能做什么

1. **迁移简单规则**：只挑能够用现有 Semgrep/Opengrep 或 ast-grep 稳定表达的规则，首批控制在 20–30 条，并复用现有 `run_custom_rule` 与 `BaselineSastRunner`。
2. **增强 Agent 知识规则**：无法用标准引擎表达、但审计价值高的语义/框架知识，转成 `AuditRule` 的检查点、Prompt、CWE、修复建议与反例说明，交给现有 Agent 流程判断。
3. **补充评测样本**：从规则库抽取正反例，验证标准引擎改写规则和 Agent 的实际新增 TP、误报与修复后误报。
4. **轻量完善标准引擎知识层**：只补现有索引/检测器中的框架 source/sink/入口特征、风险权重和 Prompt 上下文，不新增执行引擎。

### 10.3 明确放弃什么

- 不追求把 345 条非库 SSA 规则等价迁入标准引擎；其中真正依赖复杂 SSA、跨过程调用图或引擎扩展能力的规则，在只有标准引擎的前提下无法无损表达。
- 不为少数深层规则引入 Joern、CodeQL、Yak 或自研 SSA 编译器；如果无法用现有 Opengrep interfile/调用图/Agent 流程获得可接受的召回和误报，就接受该覆盖边界。
- 不把“规则库接入”做成新产品能力；它只是内部规则研发、Prompt 优化和评测的输入资产。

### 10.4 最终推荐

**最终推荐：不接第二套引擎，保留单标准引擎架构；只做小批量、可验证的规则迁移与 Agent 知识增强。**

这是一个“有限增强”而不是“能力等价替换”：它保持系统简单、部署和运维不变，能够提升框架专项覆盖和评测质量；但不会获得 SyntaxFlow 完整的 SSA 规则覆盖。这是当前产品约束下更合理的取舍。


---

## 十一、Java 标准引擎迁移实测（2026-12-28）

本节只验证最终约束下的方案：**不引入 Yak/SyntaxFlow 运行时，不启用 Joern/CodeQL，仅在现有标准引擎的 Opengrep 规则目录中增加少量改写后的 Java 规则。** 测试先以 `/tmp` 下的 POC 规则完成；验证通过后，最终规则已固化到 `docker/sandbox/rules/semgrep/java/deepaudit/`。

### 11.1 测试环境与语料

- 引擎：`deepaudit/sandbox-base:latest` 内的 Opengrep 2.2.0，启用 `--enable-interfile`；基准环境为当前镜像已有 118 个 Java 规则文件和 5.1 MB 全语言 semgrep-rules。
- 测试组：`JoyChou93/java-sec-code`（Java 80 个源文件，README 明确列出 CommandInject、Fastjson、Log4j、SQLI、SSTI、XStream、XXE、Shiro、QLExpress、RMI 等漏洞样例；本轮扫描 100 个文件）。
- 安全对照组：
  - `spring-projects/spring-petclinic`（50 个 Java 源文件，扫描 113 个文件）；
  - `google/gson`（271 个 Java 源文件，扫描 167 个文件，排除 test/tests/target）；
  - 项目已有 `backend/eval/fixtures/golden_v1/java_spring_cmdi_chain`（3 个 Java 文件）。
- 规则自带夹具：从官方 `syntaxflow-meta.json` 中提取 240 条 Java 非库规则的正反例，共 651 个文件（306 个正例、345 个反例）；用于检查改写规则的语义一致性，不作为真实仓库指标。

### 11.2 手工迁移的规则范围

从 SSA.to 高价值 Java 规则中挑选 **8 条**，手工改写成 **9 条** Opengrep/Semgrep YAML（MyBatis 的 Java 注解与 XML Mapper 拆成两条）：

| 原 SSA.to 规则 | 迁移后的标准引擎规则 | 方式 | 自带正例命中 | 自带反例命中 |
| :--- | :--- | :--- | ---: | ---: |
| Log4j 用户输入进入日志 | `deepaudit-java-log4j-user-input-log` | taint + Spring 参数源 | 1 | 0 |
| Fastjson 不受信数据解析 | `deepaudit-java-fastjson-untrusted-parse` | taint + `JSON.parse*` sink | 1 | 0 |
| Velocity `evaluate` SSTI | `deepaudit-java-velocity-untrusted-template` | taint + API sink | 1 | 0 |
| ModelAndView SSTI | `deepaudit-java-spring-modelandview-tainted-view` | taint + 构造器/setter sink | 3 | 0 |
| Spring 控制器视图名 SSTI | `deepaudit-java-spring-controller-user-view` | 结构匹配 `@RequestParam` 返回值 | 4 | 0 |
| MyBatis `${}` 注入 | `deepaudit-java-mybatis-annotation-dollar`、`deepaudit-java-mybatis-xml-dollar` | 结构/正则匹配 + XML `<mapper>` 范围 | 4 | 0 |
| XStream 反序列化 | `deepaudit-java-xstream-unsafe-fromxml` | 结构匹配 + 安全 allowlist 排除 | 1 | **1（规则自带负例存疑）** |
| Shiro 硬编码密钥 | `deepaudit-java-shiro-hardcoded-key` | 结构匹配 Base64 常量 + Shiro 上下文 | 1 | 0 |

9 条 YAML 合计约 353 行、36 KB（主要是 taint source 样板，生产化时可提取模板/精简）。

### 11.3 结果：真实仓库增量

| 语料 | 现有标准规则 | 标准规则 + POC 规则 | 新增 POC 命中 | 结论 |
| :--- | ---: | ---: | ---: | :--- |
| `java-sec-code`（已知漏洞测试库） | 96 条原始信号 | **103 条** | **+7 条，丢弃 0** | 7 条均落在该仓库 `README` 明确列出的漏洞/危险用法上 |
| `spring-petclinic`（安全对照） | 1 条（Actuator 配置） | 1 条 | **0** | 未新增误报 |
| `google/gson`（安全对照） | 0 条 | 0 条 | **0** | 未新增误报 |
| `golden_v1/java_spring_cmdi_chain` | 1 条（已知命令注入） | 1 条 | **0** | 未新增误报 |

`java-sec-code` 上新增的 7 条信号：

1. `Fastjson.java:23`：`@RequestBody` 参数进入 `JSON.parseObject(params)`；
2. `Log4j.java:20`：`@RequestMapping` 方法参数进入 Log4j `logger.error(token)`；
3. `SSTI.java:37`：请求参数进入 `Velocity.evaluate(..., template)`；
4. `XStreamRce.java:27`：请求体进入 `XStream.fromXML(...)`，且显式 `AnyTypePermission.ANY`；
5. `UserMapper.java:20`：MyBatis `@Select("... '${username}'")`；
6. `UserMapper.xml:4`：MyBatis Mapper 的 `${_parameter}` 与 `${order}`；
7. `Shiro.java:20`：硬编码 Base64 加密密钥进入 Shiro `AesCipherService`。

其中 `Log4j.java` 在基准中只有不相关的 `unrestricted-request-mapping` 通用告警，Fastjson、SSTI、XStream、MyBatis 的 5 个文件完全没有标准引擎告警；`Shiro.java` 基准有 `object-deserialization`，但缺少硬编码密钥告警。新增结果不是重复命中，而是补充了独立漏洞机制。

### 11.4 性能与运行开销

在相同容器、相同 `--enable-interfile` 参数下重复 3 次（含 Docker 启动时间）取中位数：

| 语料 | 基准规则 | 基准 + POC | 增量 |
| :--- | ---: | ---: | ---: |
| `java-sec-code`（100 文件） | 2.60 s | 2.61 s | +0.01 s |
| `spring-petclinic`（113 文件） | 1.21 s | 1.27 s | +0.06 s |

在 118 个现有 Java 规则文件上追加 9 条规则，没有可见的资源/启动复杂度变化，无需新增镜像、容器或配置中心。生产测试需要进一步扩大仓库规模，但当前证据不支持“第二套引擎”的必要性。

### 11.5 发现的质量陷阱

1. **不能盲信自带 `safefile` 标注。** XStream 负例只调用 `xstream.setMode(XStream.NO_REFERENCES)`；`NO_REFERENCES` 仅关闭引用处理，不是类型白名单，现代 XStream 需要 `allowTypes`/`addPermission`。我们的改写规则因此将该负例也报告出来，这属于正确行为，不是误报。
2. **结构规则容易把“使用了危险 API”误当作“漏洞已达成”。** 例如 Freemarker 的原始结构规则把常量字符串放入模板数据模型也会判定为可疑；如果迁移，应改成“请求输入进入模板名/模板内容”的 taint 规则，而不是照搬。
3. **不同 SSA 规则可迁移性差异很大。** API 精确匹配、简单 taint、Bean/注解结构规则通常可直接迁移；依赖跨文件对象别名、复杂调用链、Spring 运行时配置或 Authority 语义的规则，难以无损写成 Semgrep，更适合作为 Agent 审计检查项，而不是强行改写。
4. **测试覆盖不能只看“规则自带样例”。** 真实仓库中 8 条规则出现 7 条命中，而安全仓库和现有负例基本 0 误报；后续仍应在内部 Java 项目上抽样复核，防止对测试集过拟合。

### 11.6 实测结论

**建议：Go（仅 Java 小批量规则迁移，不做引擎级接入）。**

- 对当前 `standard` 引擎的现有 Java 规则，SSA.to 至少能补上 Log4j、Fastjson、Velocity/ModelAndView SSTI、MyBatis `${}`、XStream、Shiro 密钥等**标准 semgrep-rules 未覆盖的高价值模式**。
- 8 条规则改写即可在已知漏洞语料增加 **7 条精准信号**，在 3 组安全/基准对照上 **0 条新增误报**（XStream 的负例本身不具备安全 allowlist，需按正确语义修正），性能增量可以忽略。
- 这是**规则库增强**，不是 SSA 分析引擎能力复制：不要试图把 111 条 Java SSA 规则全部机械翻译，也不要把结构规则当成等价 SSA。建议第一批只做 20–30 条可稳定表达、能在真实 Java 仓库产生新增 TP 的规则，优先覆盖：Log4j/lookup、Fastjson、XStream、Shiro 密钥、Velocity/ModelAndView/FreeMarker（仅 taint 版）、MyBatis `${}`、以及现有 semgrep-rules 缺口中的 Spring 配置语义检查。
- 验收门槛沿用第七节，但针对 Java 可简化：20–30 条规则在内部仓库/公开已知漏洞仓库新增至少 10 个高置信 TP、误报可被现有 Agent 消化、性能增量 <10%、不新增运行时依赖；达到后固化为 `AuditRule` 知识 + Java 标准规则包，否则停止。

> 实测边界：本轮没有运行 Yak/SyntaxFlow 二进制，也没有测试 Joern/CodeQL；验证的是“将 SSA.to 规则迁移到现有 standard 引擎是否有效”。8 条是面向已知空白的高价值样本，不代表全库平均迁移成功率；不能据此宣称 1,281 条规则都能带来同等收益。

### 11.7 最终落地位置

- 规则包：`docker/sandbox/rules/semgrep/java/deepaudit/`，当前共 19 个 Java YAML 规则文件（第一批 9 个，第二批新增 10 个，详见第十二节）。
- 镜像构建：`Dockerfile.base` 在复制上游 semgrep-rules 后执行 `COPY rules/semgrep/ /opt/rules/semgrep/`，把本地规则覆盖到 `/opt/rules/semgrep/java/deepaudit/`。
- 构建验收：`Dockerfile.base` 的离线构建检查同时验证当前规则数（19 条）存在，并分别用 Opengrep 与 Semgrep 对 MyBatis `${}` 样例确认可加载、可命中；`build.sh base` 和 `jvm-go` 也检查规则数。
- Java 运行时：Java/Kotlin/Go 任务仍由 `jvm-go` profile 路由；`Dockerfile.jvm-go` 从 `deepaudit/sandbox-base:latest` 继承，因此规则文件自动进入 `jvm-go`，不需要修改 DTO、路由或 `BaselineSastRunner`。
- 发布顺序：先构建/发布 base，再以其 digest 或最新 base 构建/发布 jvm-go；两个镜像标签需要成对更新。
- 回归测试：`backend/tests/test_java_rule_pack.py` 校验 19 条规则的 ID、语言、严重级别、CWE/技术元数据及 base → jvm-go 的继承关系。
- 缓存失效：标准引擎基线缓存版本 `CACHE_VERSION` 从 1 提升到 2，避免已有项目继续命中旧的基线扫描结果而看不到新增规则。
- 本地构建实测：第一批重建后，`deepaudit/sandbox-base:latest` 和 `deepaudit/sandbox-jvm-go:latest` 均含当时 9 条规则，`SandboxImageRouter` 对 Java 选择 `jvm-go`，实际 `BaselineSastRunner` 返回 7 条 `deepaudit-java-*` 信号。Opengrep 总告警从 96 到 103，Semgrep fallback 同样命中 7 条新增规则；PetClinic、Gson、golden Java 对照均保持 0 新增。第二批落地后规则数扩展到 19，最终镜像验证见第十二节。

---

## 十二、Java 规则包第二批扩展（2026-12-28）

第一批建立镜像叠加、`jvm-go` 继承和测试链路后，第二批继续从 Java 非库 SSA 规则中补充 **10 条**，规则包由 9 条扩展到 **19 条**。所有规则仍以 `deepaudit-java-*` 命名，位于 `docker/sandbox/rules/semgrep/java/deepaudit/`，不使用第二套引擎。

### 12.1 新增规则

| 原 SSA.to 规则（sha256 前缀） | 新增规则 ID | 检测内容 | 方式 |
| :--- | :--- | :--- | :--- |
| `08bc30827373` | `deepaudit-java-freemarker-untrusted-template` | 请求输入编译为 FreeMarker `Template` | taint |
| `d7dbe8cb2437` | `deepaudit-java-system-setproperty-untrusted-value` | 请求数据进入 `System.setProperty` | taint |
| `a17b8a577b3d` | `deepaudit-java-jdbc-hardcoded-credentials` | `DriverManager`/`DataSource`/连接池硬编码密码 | 结构匹配 |
| `b0062b3380a5` | `deepaudit-java-multipart-original-filename-path` | `MultipartFile.getOriginalFilename()` 直接拼入文件路径 | 结构匹配 |
| `0c8bc235b3ae` | `deepaudit-java-untrusted-file-delete` | 请求/Multipart 输入进入文件删除 | taint |
| `8b4ed9e5de53` | `deepaudit-java-session-untrusted-value` | 请求数据写入 `HttpSession` 属性值 | taint |
| `0e59a2d746e6` | `deepaudit-java-session-untrusted-attribute-name` | 请求数据控制 `HttpSession` 属性名 | taint |
| `7ed9cfc40545` | `deepaudit-java-sensitive-header-console` | `Authorization`/Cookie/Token 等请求头输出到控制台 | taint |
| `2de53b120e8e` | `deepaudit-java-oxm-unmarshaller-untrusted-source` | `StringSource`/`StreamSource`/`SourceFactory` 进入 Spring OXM `Unmarshaller.unmarshal` | taint |
| `1a3010e7f88d` | `deepaudit-java-weak-rsa-keyspec` | `RSAKeyGenParameterSpec` 密钥位数小于 2048 | 数值比较 |

### 12.2 验证结果

- **双引擎自带正反例**：10 条新规则分别用 Opengrep 2.2.0 和 Semgrep 1.187.0 单独验证，全部命中各自正例、未命中各自反例；无规则解析错误。
- **全部 19 条规则交叉扫描 651 个 Java 夹具文件**：19 条规则均产生预期命中；复核后发现跨规则命中主要来自 JDBC 硬编码密码样例（这些文件确实包含字面量密码），Multipart 与 Session 规则在安全样例上的误报已通过类型约束/结构化改写消除。
- **安全仓库验证**：规则包在 `spring-petclinic`（113 文件）、`google/gson`（167 文件）、`golden_v1/java_spring_cmdi_chain`（3 文件）、`apache/shiro`（787 个非测试 Java 文件）、`spring-mvc-showcase`（42 文件）上新增命中均为 0，未观察到新的误报。
- **真实漏洞仓库**：`java-sec-code` 上第一批规则仍稳定命中 7 条目标信号；第二批规则没有在该仓库中强行制造命中，说明规则选择不是按样本硬凑。新增规则的覆盖证据主要来自各自正反例和无误报控制组，后续应在含对应写法的内部 Java 仓库继续观察。
- **缓存**：由于确定性规则内容更新，基线缓存版本已提升到 2；已有项目不会继续复用规则更新前的基线结果。
- **最终镜像**：已重建 `deepaudit/sandbox-base:latest` 与 `deepaudit/sandbox-jvm-go:latest`，两者均含 19 条规则；通过 `jvm-go` 直接扫描 `java-sec-code` 得到 103 条总结果、其中 7 条 `deepaudit-java-*`，PetClinic/Gson/golden/Shiro/Spring MVC showcase 的 `deepaudit-java-*` 命中均为 0。

### 12.3 第二批落地结论

这次扩展没有改变系统复杂度：仅增加 10 个 YAML、将构建自检和元数据测试从 9 条更新到 19 条，仍由 `Dockerfile.base` 复制、`jvm-go` 继承、`BaselineSastRunner` 自动加载。它优先补充了标准引擎当前缺失的高置信 Java 检测面：模板构造注入、硬编码数据库凭据、Multipart 路径、文件删除、Session 信任边界、敏感头输出、OXM XXE 与小 RSA 密钥。


### 12.4 质量复核与有意不纳入的规则

第二批落地前又做了一次误报/重复复核，规则数保持 19，没有为了凑数量扩大范围：

- **收紧 Multipart 规则**：从泛化 taint 改为只匹配“原始文件名直接进入文件路径”的结构；不再把 UUID 重命名、扩展名白名单等安全处理误报为路径穿越。
- **收紧 Session 规则**：明确限制 `HttpSession` 参数/局部变量或 `request.getSession()` 调用，避免把普通 `request.setAttribute(...)` 误当成 Session 属性写入。
- **收紧 OXM 规则**：`StringSource`/`StreamSource` 仅把方法入参或请求参数作为不可信来源；常量 Source 不再自动上报。
- **收紧敏感头规则**：只匹配 Authorization、Cookie、Access-Token、X-Session 等明确敏感头名，不用宽泛的 `auth` 子串。
- **JDBC 凭据规则**：覆盖 `DriverManager.getConnection`、`DataSource.getConnection`、常见连接池 `setPassword`，但排除环境变量、空字符串；保留对局部字面量常量的识别。
- **暂不纳入 SSRF、文件下载、通用 XSS**：现有上游 `tainted-url-host`、`tainted-file-path`、XSS 规则已覆盖主要路径；只有当真实项目评测出现可复现漏报时才补，避免重复告警。
- **暂不纳入密码重置、IDOR、OAuth2 scope 回退、WebFlux matcher、PATCH 只读字段、Dispatcher 覆盖、Session 超时**：这些依赖业务授权语义或框架运行期配置，不适合伪装成高置信 Semgrep 规则，应作为 Agent 审计检查项/提示词知识，而不是硬塞进扫描器。
- **暂不纳入 Thymeleaf 配置规则**：规则自带正例是正常 `classpath:/templates/` 配置，直接迁移会产生高误报。
- **暂不纳入 MessageDigest 配置弱哈希规则**：需要跨 Java 与 `.properties` 关联键值，当前 Semgrep 表达并不可靠；现有硬编码 MD5/SHA-1 规则已覆盖一部分。
