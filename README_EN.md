# DeepAudit-Max

[简体中文](README.md) | **English** | [日本語](README_JA.md)

[![Version](https://img.shields.io/badge/version-5.0.0-blue.svg)](https://github.com/liukun03/DeepAudit-Max/releases)
[![License](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)
[![Python](https://img.shields.io/badge/Python-3.11%2B-3776ab.svg)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.100%2B-009688.svg)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React-18-61dafb.svg)](https://reactjs.org/)

**DeepAudit-Max** is the **Max-enhanced fork** of [lintsinghua/DeepAudit](https://github.com/lintsinghua/DeepAudit), maintained at [liukun03/DeepAudit-Max](https://github.com/liukun03/DeepAudit-Max), currently at version **5.0.0**.

The original project already provides deterministic code indexing, the six-phase multi-agent audit engine, HardGate validation, Joern/CodeQL engines, Docker sandboxes, and baseline reporting. DeepAudit-Max does not reimplement those foundations. It focuses on the gaps that matter in production: **durable task execution, multi-user controls, model governance, observability, reliable reporting, and maintainable operations**.

> This README focuses on what DeepAudit-Max adds, changes, and fixes relative to the upstream project. The complete code and commit-by-commit history are available at [commits/master](https://github.com/liukun03/DeepAudit-Max/commits/master/).
>
> To preserve upgrade compatibility, the `deepaudit` package name, database name, Docker image repository, environment variable prefixes, and API paths remain unchanged. DeepAudit-Max is the public project name of this fork.

---

## Core Differences from the Original Project

| Area | Original DeepAudit | DeepAudit-Max |
| --- | --- | --- |
| Task execution | Tasks were primarily executed in the API process and lacked a complete lease/retry/recovery model | PostgreSQL `task_jobs` queue plus a standalone `worker.py`; priority, lease renewal, retry backoff, graceful shutdown, orphan cleanup, and cross-process cancellation |
| Task model | Legacy and new task stacks coexisted; audit, file, and instant-analysis workflows were fragmented | Unified `AgentTask` + `task_jobs` for `agent_audit`, `file_scan`, and `instant_analysis`; legacy task stack removed (migration 026) |
| Instant analysis | Request-style analysis without a full durable lifecycle | Queued execution, persisted history, queued/running/completed/failed/cancelled states, pagination, cancellation, terminal-record protection, and PDF export |
| File scan | Mainly depended on the full Agent workflow or legacy scanning | New `analysis_mode=file_scan`: bounded per-file LLM analysis sharing Finding, event stream, report, and rescan infrastructure |
| Model configuration | Limited user-level single model configuration | Multi-profile `LLMConfigProfile` (private/public), admin-controlled public profiles, defaults, model discovery, endpoint allowlist, reasoning strength/history policy, and role-level overrides |
| Users and permissions | Primarily email registration, with weaker approval, employee-ID, ownership, and visibility boundaries | Username or email login, optional email, employee-ID usernames, registration switch/approval, forced password change, bootstrap admin and reset command, task ownership/visibility checks |
| Observability | No full runtime monitor or unified log center | Administrator Runtime Monitor (queues, Worker leases, containers, services, DB health, trends, controls) and Log Center (audit/model/sandbox/system logs, filters, export, retention) |
| Reporting | Baseline reporting with mixed client/server responsibilities | Unified server-side Markdown / JSON / HTML / PDF, shared export options, background report jobs, cached Finding translation (improving Chinese report readability), filename normalization, and headless-browser fallback when WeasyPrint is unavailable |
| Audit engine | Six-phase engine and baseline HardGate | Source-snippet anchoring before HardGate, Architect slice splitting, bulk SAST triage, cross-task baseline cache, token/cache optimization, Java rule pack, Joern/CodeQL fixes, and VulnGym evaluation |
| UI | Traditional pages and limited task comparison views | Redesigned dashboard, projects, unified task list, task detail workbench, merged audit rules/prompts, system/personal settings, runtime monitor, and log center |
| Production deployment | Mainly a single backend image and GHCR deployment | Alibaba Cloud ACR `linux/amd64` 5.0.0 images; production Compose split into `db-migrate`, `backend`, `worker`, and `frontend`, with health checks and queue mode |

---

## Added Capabilities

### 1. Durable PostgreSQL Task Queue and Standalone Worker

Implementation: `backend/app/worker.py`, `backend/app/services/task_queue.py`, `backend/app/services/task_execution.py`, `backend/app/services/task_lifecycle.py`, `backend/app/models/task_job.py`.

- PostgreSQL is the source of truth for jobs, leases, attempts, and retry state;
- Uses `SKIP LOCKED` for claiming, with task priority, availability time, and expired-lease recovery;
- `embedded` mode for development/tests and `queue` mode for production; production Compose uses a dedicated `worker` service;
- Reserves interactive capacity so long Agent audits cannot starve instant analysis;
- Supports resource slots per user/model profile, Worker heartbeat files, maximum attempts, and retry backoff;
- Broadcasts cancellation across processes using Redis Pub/Sub; PostgreSQL events provide replayable history;
- Applies retention cleanup to terminal jobs, events, checkpoints, and sandbox containers; recovers crashed Jobs according to policy or preserves checkpoint resume.

**Problem solved / benefit**: keeps long-running jobs out of the API process, prevents task loss on restarts, and improves concurrency utilization, recoverability, and production stability.

### 2. Unified Task Model and File-Level Fast Scan

Implementation: `backend/app/models/agent_task.py`, `backend/app/services/audit_engine/fast_scan.py`, `backend/app/services/task_lifecycle.py`.

- Unifies Agent audits, file scans, and instant analysis under a shared lifecycle and status model;
- Adds `analysis_mode=file_scan` for bounded per-file LLM analysis without the full multi-agent workflow;
- Supports rule sets, prompt templates, target files, exclusion patterns, recovery, and rescanning;
- Each file maps to an audit slice; results flow into unified `AgentFinding`, event, statistics, and report systems;
- Removes the legacy `audit_tasks` / `audit_issues` stack and uses `AgentTask` APIs across backend and frontend;
- Lets the task list compare Agent audits and file scans by mode, status, quality score, severity, and creation time.

**Problem solved / benefit**: removes duplicate task stacks and inconsistent state models, and avoids running the full heavy Agent workflow for small changes, making file scans faster and cheaper.

### 3. Queued Instant Analysis and History

Implementation: `backend/app/services/instant_analysis.py`, `backend/app/api/v1/endpoints/scan.py`, `frontend/src/pages/InstantAnalysis.tsx`.

- Instant analysis is queued and persisted rather than handled as a one-shot request;
- Supports the full `queued → analyzing → completed / failed / cancelled` lifecycle;
- Provides global/my history, pagination, search, cancellation, terminal deletion, and batch cleanup;
- Prevents deletion of queued/running records and asks for confirmation before deletion;
- Freezes the model profile at submission time so in-flight jobs keep a stable configuration;
- Shares a concurrency bucket per user + model profile to prevent unbounded concurrency;
- Provides server-side PDF report export.

**Problem solved / benefit**: prevents request timeouts, lost results, untraceable jobs, and uncancellable work in instant analysis, while adding queueing, history, recovery, and export.

### 4. Multi-Profile Model Management and Governance

Implementation: `backend/app/models/llm_config.py`, `backend/app/services/llm/config_profiles.py`, `backend/app/services/llm/model_discovery.py`, `backend/app/services/llm/reasoning_policy.py`.

- Stores multiple LLM configuration profiles and distinguishes private profiles from administrator-created public profiles;
- Regular users can manage only their own profiles; public profiles are admin-controlled;
- Adds default profiles, model discovery, model selection, connection testing, and per-agent-role model overrides;
- Adds an editable model endpoint allowlist and structured endpoint diagnostics;
- Normalizes OpenAI-compatible base URLs and appends or removes `/v1` as needed; Ollama uses the OpenAI-compatible API;
- Adds `auto / keep / drop / recent` reasoning-history policies to reduce unnecessary `reasoning_content` tokens and cache invalidation;
- Converts USD estimates to CNY and handles provider-specific cost fields.

**Problem solved / benefit**: removes confusion around switching multiple models, unclear public/private boundaries, and hard-to-diagnose endpoint errors, lowering model integration and maintenance cost.

### 5. Accounts, Registration Approval, and Multi-User Controls

Implementation: `backend/app/api/v1/endpoints/auth.py`, `backend/app/api/v1/endpoints/users.py`, `backend/app/services/system_settings.py`.

- Allows username (employee ID) or email login; email is no longer mandatory;
- Lets administrators toggle public registration and require approval for new users;
- Adds user approval, enable/disable, and protection for the last administrator;
- Adds bootstrap-admin handling and the `reset-admin-password` CLI;
- Adds forced password change, token-version session invalidation, login rate limiting, and security audit logs;
- Fixes task visibility, project creator search, member search, and public model-profile permissions;
- Lets administrators inspect users, roles, approval status, and recent activity; users manage personal Git credentials and SSH keys.

**Problem solved / benefit**: addresses uncontrolled registration, account handover, password resets, and privilege boundaries in team deployments, making multi-user collaboration safer and auditable.

### 6. Runtime Monitor, Log Center, and System Settings

Implementation: `backend/app/services/runtime_monitor.py`, `backend/app/services/log_center.py`, `backend/app/services/log_retention.py`, `backend/app/services/system_settings.py`, `backend/app/api/v1/endpoints/runtime.py`, `backend/app/api/v1/endpoints/logs.py`.

- **Runtime Monitor**: engine version and modes, Docker services/sandboxes, queue depth, Worker leases, active tasks, DB health, resource metrics, and trends; administrators can start, stop, and restart managed containers;
- **Log Center**: unifies operation, authentication, task, model-call, sandbox, system, and security logs with category/level/user/module/time/keyword filters, pagination, and CSV/JSON export;
- **Log security and retention**: masks API keys, tokens, and passwords; supports log retention cleanup, task-log cleanup, and write circuit breaking;
- **System Settings**: database-backed administrator configuration for models/translation, analysis/engine, runtime/resources, access control, queue concurrency, sandbox limits, log retention, and registration policy;
- **Personal/System separation**: personal models, analysis settings, Git platforms, SSH, and data are separated from administrator configuration.

**Problem solved / benefit**: reduces the need to SSH into servers when tasks stall, containers fail, or model calls break, shortening troubleshooting and making runtime state visible.

### 7. Server-Side Reports, Finding Translation, and Report Readability

Implementation: `backend/app/services/report_jobs.py`, `backend/app/services/report_generator.py`, `backend/app/services/audit_engine/reports.py`, `backend/app/services/audit_engine/report_html.py`, `backend/app/services/finding_translation.py`, `frontend/src/pages/AgentAudit/components/ReportExportDialog.tsx`.

- Generates Markdown, JSON, HTML, and PDF reports on the server with shared fields and export options;
- Supports code-snippet, remediation, metadata, and compact-mode toggles;
- Adds `AgentReportJob` with queued/translating/generating/completed states and downloadable output;
- **One-click Finding translation**: each Finding in the task workbench has a “Translate to Chinese” action. It translates the title, description, attack preconditions, evidence explanations, counter-evidence, PoC steps, and remediation guidance while leaving source code, paths, identifiers, and CWE/OWASP/CVE IDs unchanged;
- **Report readability**: when translation is enabled, untranslated Findings are translated in batch before export. Reports present the vulnerability cause, evidence chain, and remediation in readable Chinese while preserving source locations, structured evidence, and minimal fix diffs. Translations are cached by source hash and refreshed when the source changes;
- **Translation governance**: administrators can enable or disable Finding translation and select its model profile in System Settings. Existing translations are reused during export to avoid repeated LLM calls;
- Escapes untrusted text in HTML reports and normalizes report filenames;
- Produces quick-scan-specific reports and supports rescan lifecycles;
- Falls back to headless Chrome/Chromium PDF generation when WeasyPrint system libraries are unavailable.

**Problem solved / benefit**: makes English Findings and reports faster to review in Chinese, unifies report formats, avoids blocking long exports, and prevents repeated translation calls, improving review, delivery, and reproduction efficiency.

### 8. Audit Engine and Evaluation Enhancements

Implementation: `backend/app/services/audit_engine/`, `backend/eval/vulngym.py`, `backend/app/services/audit_engine/blackboard/hard_gate.py`.

- **HardGate source anchoring**: before lexical validation, locates claimed source snippets using normalized exact line matching → lexical token subsequence → unique cross-file match in the current slice; only unique matches are auto-corrected; ambiguous matches remain visible for review;
- **Slicing and triage**: splits oversized Architect slices while preserving entry points and signal ownership; supports bulk SAST triage as false-positive/duplicate/skipped;
- **Cache and efficiency**: project + source fingerprint + rules/image/options scoped baseline cache; invalidates cache when rule packs change; reduces unnecessary reasoning-history replay;
- **Standard-engine tuning**: improves token budgets, budget protection, LSP/SAST merging, file filtering, and detection strategy;
- **Java rule pack**: adds 19 Semgrep rules for MyBatis, Fastjson, Spring, Shiro, Log4j, XStream, Velocity, and related patterns;
- **Joern / CodeQL reliability**: Joern 4.0.721, non-JSON diagnostic filtering between result sentinels, executable tmpfs for JNI; CodeQL resource and permission fixes; OSV advisory disambiguation;
- **VulnGym harness**: evaluates pinned repo/commit snapshots across `standard`, `deep_joern`, and `deep_codeql`.

**Problem solved / benefit**: reduces model hallucination and line-number drift, improves slice coverage, triage efficiency, and result trustworthiness, and avoids wasted token consumption.

### 9. Sandbox Toolchain and Deployment

Implementation: `docker/sandbox/`, `docker-compose.prod.yml`, `docker-compose.prod.cn.yml`, `docs/DEPLOYMENT.md`.

- Adds OpenGrep and PHP/C/C++ coverage, updates Gitleaks/OSV-Scanner, and installs common Python web/security dependencies in the base sandbox;
- Routes `base`, `jvm-go`, `native`, and `deep` images by language and engine mode; CodeQL is optional in the Deep image;
- Supports Joern 4.0.721, proxy downloads, multi-platform builds, and offline image validation;
- Publishes Alibaba Cloud ACR `linux/amd64` backend, frontend, sandbox, jvm-go, native, and deep images;
- Adds migration, Worker, health check, Docker socket, and managed-container labels to production Compose.

**Problem solved / benefit**: addresses missing language tooling, image-pull friction, deep-engine environment differences, and scattered deployment steps, improving scan coverage and deployment success rate.

### 10. Web UI and Workbench Redesign

- Unified collapsible sidebar, mobile drawer, English/Chinese switching, and light/dark/system themes;
- Redesigned dashboard, project cards, multi-tab project details, unified task list, and merged rules/prompts page;
- Redesigned task detail workbench with live/history trace, execution tree, audit slices, Finding evidence chain, attack surface/shared blackboard, SAST pool, token/cost statistics;
- Added administrator runtime monitor, log center, system settings, and personal settings;
- Added report export dialog, status cards, filters, and responsive mobile layouts.

**Problem solved / benefit**: addresses difficult task comparison, opaque audit progress, scattered settings, and poor mobile usability, reducing onboarding and daily-operation cost.

---

## Problems Fixed

### Tasks and Queue

- Fixed 32-bit storage risks for Worker/run IDs by switching to 64-bit fields;
- Fixed orphaned `agent_task_runs` and context artifacts after task deletion;
- Prevented deletion of queued/running instant-analysis records;
- Fixed cancellation handling during database refresh;
- Fixed task visibility, project creator search, task-list search, and task ownership checks;
- Removed the split between legacy task APIs and the new `AgentTask` model.

### Authentication, Permissions, and Projects

- Fixed unreliable submission of browser-autofilled login forms;
- Invalidated old sessions after password reset through token versioning;
- Restricted public model profiles to administrators;
- Fixed cross-user project/task access, deletion, and instant-analysis history boundaries;
- Fixed empty-email, username-login, approval-state, and bootstrap-admin edge cases;
- Fell back to Git transport when GitHub API rate limits block repository import.

### Archives, Uploads, and Deployment

- Skips symlinks, device files, and other special entries when extracting ZIP archives;
- Enforces limits for entry count, file size, total extracted size, and compression ratio;
- Hardened ZIP previews, upload paths, shell CRLF/LF handling, and static-resource permissions;
- Fixed production migration order, health checks, Worker startup, and container permissions.

### Models and APIs

- Fixed OpenAI-compatible endpoints missing or duplicating `/v1`;
- Fixed Ollama calls through the OpenAI-compatible adapter;
- Added structured endpoint diagnostics and correct public model-profile authorization;
- Improved API error handling, offline backend diagnostics, and duplicate error reload controls;
- Reduced token consumption and prompt-cache invalidation from reasoning-history replay.

### Audit Engine, Sandbox, and Deep Engines

- Anchors model-reported source snippets before HardGate validation to correct line drift;
- Splits oversized Architect slices and preserves entry-point ownership;
- Supports bulk SAST triage, custom rule defaults, and authorized rule snapshots;
- Invalidates baseline cache when the Java rule pack changes;
- Filters non-JSON Joern diagnostics and permits executable tmpfs for JNI;
- Scales CodeQL resources and fixes query-pack permissions;
- Disambiguates OSV advisories and aligns regression fixtures.

### Reporting and UI

- Adds Finding translation and batch translation before export, making English vulnerability descriptions, evidence explanations, and remediation guidance easier for Chinese teams to read while avoiding repeated model calls;
- Falls back to a headless browser when WeasyPrint system libraries are unavailable;
- Unifies report formats, export fields, report language, filenames, and Finding-translation caching;
- Fixes initial task-detail rendering, error pages, login autofill, mobile display, and duplicate renders;
- Fixes light/dark contrast, chart clipping, log scrolling, and large-text rendering.

---

## Key Commit Index

| Change | Key commits |
| --- | --- |
| Queue-mode Worker, lifecycle, file scan | [`d073f08`](https://github.com/liukun03/DeepAudit-Max/commit/d073f08) |
| Queued instant analysis and persistence | [`bf56da2`](https://github.com/liukun03/DeepAudit-Max/commit/bf56da2) |
| Multi-profile LLM configuration | [`d92c6d4`](https://github.com/liukun03/DeepAudit-Max/commit/d92c6d4) |
| Default models, discovery, history scope | [`e1f4506`](https://github.com/liukun03/DeepAudit-Max/commit/e1f4506) |
| Registration approval and employee-ID usernames | [`b8e74c0`](https://github.com/liukun03/DeepAudit-Max/commit/b8e74c0) |
| Unified log center and retention | [`4c1c6ce`](https://github.com/liukun03/DeepAudit-Max/commit/4c1c6ce) |
| Runtime Monitor and container controls | [`8ef4dcd`](https://github.com/liukun03/DeepAudit-Max/commit/8ef4dcd) |
| Server-side reporting and background jobs | [`45f9455`](https://github.com/liukun03/DeepAudit-Max/commit/45f9455) [`3471b48`](https://github.com/liukun03/DeepAudit-Max/commit/3471b48) |
| Standard-engine token/efficiency optimization and cache | [`1ee0e61`](https://github.com/liukun03/DeepAudit-Max/commit/1ee0e61) |
| Architect slice split and triage diagnostics | [`7b7197b`](https://github.com/liukun03/DeepAudit-Max/commit/7b7197b) |
| HardGate source-snippet anchoring | [`8b02b1d`](https://github.com/liukun03/DeepAudit-Max/commit/8b02b1d) |
| Java security rule pack | [`6a10b22`](https://github.com/liukun03/DeepAudit-Max/commit/6a10b22) |
| VulnGym evaluation harness | [`cb8de22`](https://github.com/liukun03/DeepAudit-Max/commit/cb8de22) |
| ACR images, branding, light-mode UI screenshots | [`8bf5d20`](https://github.com/liukun03/DeepAudit-Max/commit/8bf5d20) [`fdb2cee`](https://github.com/liukun03/DeepAudit-Max/commit/fdb2cee) |

For the complete history, see [commits/master](https://github.com/liukun03/DeepAudit-Max/commits/master/).

---

## UI Differences (Light Mode)

> The screenshots below come from the current running system with local demo data and use light mode.

### Overview and Projects

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/README-show/dashboard.png" alt="DeepAudit-Max dashboard" width="100%"><br>
<b>Smart Dashboard</b><br>
Projects, tasks, risks, quality score, trends, risk distribution, project overview, and quick actions in one view.
</td>
<td width="50%" valign="top">
<img src="docs/assets/README-show/agent-tasks.png" alt="DeepAudit-Max unified task list" width="100%"><br>
<b>Unified Task List</b><br>
Agent audits and file scans compared by status, quality score, severity, and creation time.
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/projects.png" alt="DeepAudit-Max projects" width="100%"><br>
<b>Project Workspace</b><br>
Project totals, source filters, search, card/list views, and project-level metrics.
</td>
<td valign="top">
<img src="docs/assets/README-show/project-detail.png" alt="DeepAudit-Max project detail" width="100%"><br>
<b>Project Details</b><br>
Overview, audit tasks, issue management, reports, members, activity, and settings.
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/agent-audit.png" alt="DeepAudit-Max Agent Audit entry" width="100%"><br>
<b>Agent Audit Entry</b><br>
Terminal-style landing page, system status, interactive commands, and audit history.
</td>
<td valign="top">
<img src="docs/assets/README-show/instant-analysis.png" alt="DeepAudit-Max instant analysis" width="100%"><br>
<b>Instant Analysis</b><br>
Code/file input, model profiles, queue state, and persistent history.
</td>
</tr>
</table>

### Task Detail Workbench

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-trace.png" alt="DeepAudit-Max live audit trace" width="100%"><br>
<b>Live Trace</b><br>
Live/history replay, Agent filters, execution tree, slices, token and duration stats.
</td>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-findings.png" alt="DeepAudit-Max findings and evidence" width="100%"><br>
<b>Findings and Evidence</b><br>
Severity, CWE, file/line, PoC status, manual triage, and a per-Finding “Translate to Chinese” action; translation improves the readability of Chinese reports.
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/audit-surface.png" alt="DeepAudit-Max attack surface and blackboard" width="100%"><br>
<b>Attack Surface and Blackboard</b><br>
Entry points, defenses, parsing warnings, repository stats, and function summaries.
</td>
<td valign="top">
<img src="docs/assets/README-show/audit-sast.png" alt="DeepAudit-Max SAST pool" width="100%"><br>
<b>SAST Signal Pool</b><br>
Tool grouping, disposition filters, severity, and original rule locations.
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/audit-report.png" alt="DeepAudit-Max report export" width="100%"><br>
<b>Report Export</b><br>
Markdown, JSON, HTML, PDF, language switching, preview, and background export.
</td>
<td valign="top" align="center">
<img src="docs/assets/README-show/mobile-audit-trace.png" alt="DeepAudit-Max mobile task detail" width="44%"><br>
<b>Mobile Task Details</b><br>
Drawer navigation, wrapped actions, and stacked main/tree panes.
</td>
</tr>
</table>

### Administration and Configuration

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-config.png" alt="DeepAudit-Max rules and prompts" width="100%"><br>
<b>Audit Rules and Prompts</b><br>
Rule sets and prompt templates merged into one page with two tabs.
</td>
<td valign="top">
<img src="docs/assets/README-show/audit-prompts.png" alt="DeepAudit-Max prompt templates" width="100%"><br>
<b>Prompt Templates</b><br>
Enable switches, default markers, view, test, copy, and create actions.
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/runtime-monitor.png" alt="DeepAudit-Max runtime monitor" width="100%"><br>
<b>Runtime Monitor</b><br>
Queues, Workers, containers, services, database health, and resource trends.
</td>
<td valign="top">
<img src="docs/assets/README-show/log-center.png" alt="DeepAudit-Max log center" width="100%"><br>
<b>Log Center</b><br>
Auth, task, model, sandbox, system, and security logs with filters and export.
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/system-settings.png" alt="DeepAudit-Max system settings" width="100%"><br>
<b>System Settings</b><br>
Models/translation, analysis/engine, runtime/resources, and access control.
</td>
<td valign="top">
<img src="docs/assets/README-show/personal-settings.png" alt="DeepAudit-Max personal settings" width="100%"><br>
<b>Personal Settings</b><br>
Personal models, analysis settings, Git credentials, SSH keys, and data.
</td>
</tr>
</table>

---

## Quick Start

> Docker and Docker Compose are all you need for the default deployment. See the [Deployment Guide](docs/DEPLOYMENT.md) for the short path; source builds, language sandboxes, reverse proxy, backups, and upgrades are covered in [Advanced Deployment and Operations](docs/DEPLOYMENT_ADVANCED.md).

### Start in Three Steps

```bash
curl -fsSL https://raw.githubusercontent.com/liukun03/DeepAudit-Max/master/docker-compose.prod.yml -o docker-compose.prod.yml
umask 077
printf 'SECRET_KEY=%s\n' "$(openssl rand -hex 32)" > .env
docker compose -f docker-compose.prod.yml up -d
```

Open `http://localhost:3000` and sign in with `admin / Admin@12345678`; change the password immediately. Configure models in the UI after sign-in.

```bash
# Check service status and logs
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs -f backend worker
```

For production, configure your own administrator, a persistent `SECRET_KEY`, and disable public registration. See the [Deployment Guide](docs/DEPLOYMENT.md).

---

## Code Structure and Entry Points

<img src="docs/assets/README-show/architecture.svg" alt="DeepAudit-Max core audit engine architecture" width="100%">

*Shared foundation: the original deterministic index, six-phase audit, HardGate, SAST, and sandbox architecture; DeepAudit-Max adds durable queues, a standalone Worker, observability, and governance around it.*

| Path | Responsibility |
| --- | --- |
| `backend/app/worker.py` | Standalone Worker, slots, leases, heartbeat, cleanup |
| `backend/app/services/task_queue.py` | PostgreSQL queue, priority, leases, resource slots |
| `backend/app/services/task_execution.py` | Dispatch and execution for audits, file scans, instant analysis |
| `backend/app/services/task_lifecycle.py` | Unified creation, state, retry, deletion, resume |
| `backend/app/services/audit_engine/fast_scan.py` | File-level fast scan |
| `backend/app/services/instant_analysis.py` | Instant-analysis queue and history |
| `backend/app/models/llm_config.py` | Multi-profile LLM configuration |
| `backend/app/services/runtime_monitor.py` | Runtime monitor, queue, container controls |
| `backend/app/services/log_center.py` | Unified log collection, masking, export |
| `backend/app/services/report_jobs.py` | Background report generation and translation |
| `backend/app/services/audit_engine/blackboard/hard_gate.py` | Source anchoring and HardGate |
| `backend/eval/vulngym.py` | VulnGym engine evaluation |
| `frontend/src/pages/AgentAudit/` | Task detail workbench |
| `frontend/src/pages/AgentTasks.tsx` | Unified task list |
| `frontend/src/pages/RuntimeMonitor.tsx`, `frontend/src/pages/LogCenter.tsx` | Administrator observability |
| `docs/ARCHITECTURE.md`, `docs/ANALYSIS_ENGINE_OVERVIEW.md` | Architecture and engine guides |

---

## Tests and Verification

```bash
# Backend
cd backend
uv run pytest tests/audit_engine/ tests/test_security_regressions.py -q

# Frontend
cd frontend
pnpm test
pnpm type-check
pnpm build
```

The repository also includes backend tests for the queue, Worker, instant analysis, reports, translation, archives, LLM profiles, runtime monitor, log center, source anchoring, and the Java rule pack, plus OpenAPI type-generation tests.

---

## License and Attribution

DeepAudit-Max is developed on top of [lintsinghua/DeepAudit](https://github.com/lintsinghua/DeepAudit). The original architecture, baseline capabilities, and community contributions remain the work of the original author and contributors. The fork's additions, fixes, and documentation are released under [AGPL-3.0](LICENSE).

Use this project only for lawful security research, code review, and authorized testing, and comply with the original project's license, disclaimer, and security-disclosure policies.
