# DeepAudit (Enhanced Secondary Development)

[简体中文](README.md) | **English** | [日本語](README_JA.md)

[![Version](https://img.shields.io/badge/version-5.0.0-blue.svg)](https://github.com/liukun03/DeepAudit/releases)
[![License](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)
[![Python](https://img.shields.io/badge/Python-3.11%2B-3776ab.svg)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.100%2B-009688.svg)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React-18-61dafb.svg)](https://reactjs.org/)

This repository is a secondary development fork of [lintsinghua/DeepAudit](https://github.com/lintsinghua/DeepAudit), maintained at [liukun03/DeepAudit](https://github.com/liukun03/DeepAudit). It builds on the original deterministic code analysis, six-phase multi-agent security audit, HardGate validation, and Docker sandbox verification, and focuses on task scheduling, file-level scanning, model management, multi-user permissions, runtime observability, audit logs, reporting, and audit-engine reliability. The current version is **5.0.0**.

> The original architecture, baseline capabilities, and community contributions belong to the original author and contributors. This repository remains under **AGPL-3.0**. This README only describes the additions, enhancements, and fixes made in this fork.

---

## Contents

- [Project positioning](#project-positioning)
- [Web UI and Task Detail Enhancements](#web-ui-and-task-detail-enhancements)
- [New features added by this fork](#new-features-added-by-this-fork)
- [Enhanced capabilities](#enhanced-capabilities)
- [Bugs fixed](#bugs-fixed)
- [Architecture](#architecture)
- [Quick start](#quick-start)
- [Key configuration](#key-configuration)
- [Tests and verification](#tests-and-verification)
- [Upgrade notes](#upgrade-notes)
- [Documentation](#documentation)
- [License and attribution](#license-and-attribution)

---

## Project positioning

DeepAudit is an AI security audit platform for Git repositories and ZIP projects:

- Builds a deterministic code index with Tree-sitter, SQLite FTS5, call graphs, on-demand LSP, and offline SAST;
- Runs a six-phase multi-agent workflow: `Baseline → Architect → Parallel Hunt → Critic → Verifier → Report`;
- Supports `standard`, `deep_joern`, and `deep_codeql` audit engines;
- Uses isolated Docker sandboxes for SAST and verification scripts;
- Supports deep agent audits, lightweight file-by-file scans, and instant code analysis;
- Exports server-rendered Markdown, JSON, HTML, and PDF reports.

This fork mainly improves production readiness: reliable queueing and recovery, model and permission isolation for multiple users, observability and troubleshooting, report and log retention, deep-engine stability, and automatic correction of model-generated source-location drift.

---

## Web UI and Task Detail Enhancements

> All screenshots below are taken in **light mode** from the real **DEEPAUDIT v5.0.0** frontend in this repository (using local demo data), not design mockups. The UI supports English/Chinese switching, light/dark/system themes, a collapsible desktop sidebar, and a mobile drawer.

### Overview, Projects, and Task Entry

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/README-show/dashboard.png" alt="DEEPAUDIT dashboard" width="100%"><br>
<b>Smart Dashboard</b><br>
Projects, audit tasks, pending risks, and average quality score are shown first, followed by code-quality trends, risk-severity distribution, project risk overview, quick actions, and system status.
</td>
<td width="50%" valign="top">
<img src="docs/assets/README-show/agent-tasks.png" alt="DEEPAUDIT unified task list" width="100%"><br>
<b>Unified Task List</b><br>
Agent audits and file-level fast scans share one list with task/project search and All/Running/Completed/Failed filters; each row shows creator, task mode, status, quality/progress, severity counts, and creation time.
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/projects.png" alt="DEEPAUDIT project management" width="100%"><br>
<b>Project Workspace</b><br>
Top-level totals separate repository and ZIP projects. The page supports All/My Projects, source filtering, search, and card/list views; each card shows owner, language/status tags, task and finding counts, average quality score, creation time, source, and direct audit actions.
</td>
<td valign="top">
<img src="docs/assets/README-show/project-detail.png" alt="DEEPAUDIT project details" width="100%"><br>
<b>Multi-tab Project Details</b><br>
A summary strip exposes task count, completed tasks, findings, and average quality score. Project details are split into Overview, Audit Tasks, Issue Management, and Reports, together with recent activity, members, project settings, and ZIP/Git metadata.
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/agent-audit.png" alt="DEEPAUDIT Agent Audit entry" width="100%"><br>
<b>Agent Audit Entry</b><br>
The v5.0.0 terminal-style landing page shows the system version, six-phase engine status, and an interactive command prompt while offering clear paths to start an Agent audit or view previous audits.
</td>
<td valign="top">
<img src="docs/assets/README-show/instant-analysis.png" alt="DEEPAUDIT instant analysis" width="100%"><br>
<b>Instant Analysis Workbench</b><br>
A two-pane layout: select language, prompt template, and model profile, then paste code or upload files on the left; track queued and historical jobs, status, results, reports, and protected terminal-record deletion on the right.
</td>
</tr>
</table>

### Task Detail Workbench

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-trace.png" alt="DEEPAUDIT task detail live trace" width="100%"><br>
<b>Live Trace and History Replay</b><br>
Events are color-coded by thinking, tool call, agent output, verification, and informational type with timestamps. The toolbar provides history replay, event totals, Agent filtering, auto-scroll, and activity-log export; the right rail switches between execution tree and audit slices.
</td>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-findings.png" alt="DEEPAUDIT findings and evidence chains" width="100%"><br>
<b>Findings and Evidence Chains</b><br>
Summary chips show verified, statically confirmed, pending-review, and Critic-rejected counts. Filters cover severity, vulnerability type, disposition, and keyword search. Each Finding shows CWE, file/line, PoC status, and expandable evidence, remediation guidance, minimal fix diff, translation, and manual triage.
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/audit-surface.png" alt="DEEPAUDIT attack surface and shared blackboard" width="100%"><br>
<b>Attack Surface and Shared Blackboard</b><br>
Displays language distribution, entry-point count, defenses, parsing warnings, repository statistics, global defenses, and function summaries so the Architect and multi-agent shared context are visible to reviewers.
</td>
<td valign="top">
<img src="docs/assets/README-show/audit-sast.png" alt="DEEPAUDIT SAST signal pool" width="100%"><br>
<b>SAST Signal Pool</b><br>
Groups static-scan alerts by OpenGrep/Semgrep, OSV-Scanner, Bandit, and other tools; filters by tool and disposition. Each signal shows severity, rule ID, manual disposition, file path, and line number.
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/audit-report.png" alt="DEEPAUDIT report export" width="100%"><br>
<b>Multi-format Report Export</b><br>
The export panel aggregates total findings, high-severity issues, verified findings, and quality score. It supports Markdown, JSON, HTML, and PDF, report-language switching, export options, live preview, search, copy, and download.
</td>
<td valign="top" align="center">
<img src="docs/assets/README-show/mobile-audit-trace.png" alt="DEEPAUDIT mobile task detail" width="44%"><br>
<b>Mobile Responsive Layout</b><br>
On narrow screens the sidebar becomes a drawer, status and actions wrap, and the right execution tree moves below the main workbench. Live trace, filters, and evidence views remain usable at phone width.
</td>
</tr>
</table>

### Configuration, Monitoring, and Operations UI

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-config.png" alt="DEEPAUDIT audit rules and prompts" width="100%"><br>
<b>Consolidated Rules and Prompts</b><br>
Audit rules and prompt templates share one page with tab switching. Rule sets show system/custom ownership, language and rule type, enabled count, default marker, and import/create/export actions.
</td>
<td width="50%" valign="top">
<img src="docs/assets/README-show/audit-prompts.png" alt="DEEPAUDIT prompt templates" width="100%"><br>
<b>Prompt Template Management</b><br>
Template cards show purpose, system/custom labels, enable switch, prompt excerpt, and actions to view, test, copy, mark as default, create, or disable a template.
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/runtime-monitor.png" alt="DEEPAUDIT runtime monitor" width="100%"><br>
<b>Runtime Monitor</b><br>
An admin-only view with 15-second auto-refresh for engine version and supported modes, Docker/service status, queue depth, Worker leases, active tasks, database health, and resource trends.
</td>
<td valign="top">
<img src="docs/assets/README-show/log-center.png" alt="DEEPAUDIT log center" width="100%"><br>
<b>Unified Log Center</b><br>
Aggregates operation, authentication, task, model-call, sandbox, system, and security logs with totals, 24-hour/error/active-user summaries, category and level filters, search/time/module filters, pagination, and export.
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/assets/README-show/system-settings.png" alt="DEEPAUDIT system settings" width="100%"><br>
<b>Administrator System Settings</b><br>
Groups model and translation, analysis and engines, runtime and resources, and access control. Supports public/private profiles, model discovery, connection tests, reasoning effort, custom headers, and masked secrets.
</td>
<td valign="top">
<img src="docs/assets/README-show/personal-settings.png" alt="DEEPAUDIT personal settings" width="100%"><br>
<b>Personal Settings</b><br>
Personal settings are separated from system settings. Each user can independently configure models, analysis options, GitHub/GitLab/Gitea/Bitbucket/Gitblit credentials, SSH keys, and personal data without affecting others.
</td>
</tr>
</table>

### Web UI Layout Improvements

- **Unified collapsible sidebar**: Agent Audit, Dashboard, Projects, Task List, Instant Analysis, Audit Rules & Prompts, Personal Settings, System Settings, Log Center, Runtime Monitor, User Management, and Recycle Bin now share one sidebar. Admin-only routes are hidden from regular users, the active route is clearly highlighted, desktop collapses to icons, and mobile uses a drawer.
- **Persistent global controls**: Layout/theme (light/dark/system), language (Chinese/EN), account management, current version, and online status sit at the bottom of the sidebar instead of consuming main-content space.
- **Consistent page headers**: Every page uses the same icon + title + subtitle + primary-actions structure, keeping create project, create task, start audit, export logs, refresh, and other controls in predictable positions.
- **Dashboard hierarchy**: Core counts and average quality score come first, then quality trends and risk distribution; project risk cards, quick operations, and system status are secondary so the first screen stays focused.
- **Project workspace upgrades**: Project totals, search/source filters, and card/list switching are available on the list page. Project details add Overview, Tasks, Issues, and Reports tabs alongside members, recent activity, settings, and source metadata.
- **Unified task comparison**: Deep Agent audits and lightweight file scans no longer live in separate experiences. One table compares task mode, project, creator, status/progress, quality score, severity counts, and creation time and opens directly into the workbench.
- **Merged audit configuration**: Audit rules and prompt templates were consolidated into one page with two tabs. Both support enable/disable, import/export, create, and test operations, removing duplicate navigation.
- **Separation of personal and system settings**: Personal model, analysis, Git credential, and data controls are separated from administrator-only public profiles, engine policy, runtime resources, access control, user management, runtime monitoring, and logs.
- **Operational visibility**: Runtime Monitor and Log Center cover queues, Workers, containers, database health, resource trends, sandbox logs, model calls, and audit actions without requiring shell access to containers.

### Task Detail Workbench Improvements

- **Action-oriented header**: Shows task name, running/completed/failed status, audit mode, engine type, and scan scope, plus back, export report, and new audit. Resume, rescan, and stop actions appear according to task state; errors use a dedicated banner.
- **Four main tabs**: Agent audits expose Live Trace, Findings & Evidence Chains, Attack Surface & Shared Blackboard, and SAST Signal Pool. File-level fast scans switch automatically to file progress and per-file results and hide Agent/SAST panels that do not apply.
- **Live trace and history replay**: Supports SSE live updates, history replay, Agent filtering, auto-scroll toggle, log filtering, syntax-highlighted source/JSON, expandable tool I/O, evidence jumps, and JSON/Markdown activity-log export.
- **Execution tree and audit slices**: The right rail switches between Agent execution tree and audit slices. The tree shows hierarchy, event count, and finding count; slices expose status and coverage and drive the main pane when selected.
- **Statistics panel**: Shows phase completion, security score, slice coverage, SAST triage rate, token usage, active duration, prompt-cache hit rate, finding totals, and severity distribution, synchronized with backend events.
- **Findings and evidence**: Filters by severity, vulnerability type, disposition, and keyword. Finding cards expose CWE, file/line, PoC reproduction, manual triage, evidence chain, attack preconditions, remediation guidance, minimal fix diff, and optional translation.
- **Attack surface and shared blackboard**: Visualizes language mix, entry points, defenses, parsing warnings, repository statistics, global defenses, and function summaries from the architecture and shared blackboard stages.
- **SAST signal pool**: Groups raw scanner alerts by tool, filters by tool and disposition, and shows severity, rule ID, description, file/line, and manually confirmed/duplicate/false-positive status for fast triage.
- **Responsive workbench**: Desktop keeps the main workspace and audit rail side by side in a fixed viewport, with independent scrolling for long logs and code. Mobile wraps the header, moves the execution tree below, and stacks panes vertically to avoid horizontal overflow and layout jitter.

---

## New features added by this fork

### 1. Durable PostgreSQL task queue and standalone Worker

Added `backend/app/worker.py`, `backend/app/services/task_queue.py`, and the `task_jobs` model:

- PostgreSQL is the source of truth for pending jobs, leases, and recovery;
- API and task execution are separated by a standalone Worker process;
- Supports `TASK_EXECUTION_MODE=embedded` for development/tests and `queue` for production;
- Task priorities, lease renewal, lease expiry recovery, retry backoff, and maximum attempts;
- Reserved interactive capacity so long agent audits cannot starve instant analysis;
- Per-model-profile concurrency slots;
- Retention cleanup for finished tasks, events, checkpoints, and logs;
- Admin queue overview, lease owners, queue depth, and running-task statistics.

Key environment variables:

```dotenv
TASK_EXECUTION_MODE=queue
WORKER_CONCURRENCY=2
WORKER_INTERACTIVE_CONCURRENCY=1
WORKER_LEASE_SECONDS=120
WORKER_MAX_ATTEMPTS=2
WORKER_RETRY_BACKOFF_SECONDS=5
```

### 2. File-level fast scan mode

Added `analysis_mode=file_scan` (`backend/app/services/audit_engine/fast_scan.py`):

- Uses the same `AgentTask` model as deep agent audits;
- Performs bounded per-file LLM analysis without the full multi-agent workflow;
- Supports rule sets and prompt templates;
- Writes findings to the unified `AgentFinding`, event stream, and report system;
- Supports recovery, rescanning, and status queries;
- Automatically disables deep-engine options that do not apply to this mode.

### 3. Persistent and queued instant analysis

Added `backend/app/services/instant_analysis.py`:

- Instant analysis is queued instead of handled as a single request;
- Task state and results are persisted as searchable history;
- Supports pagination, cancellation, and interrupted-task recovery;
- Deletion is restricted to terminal records;
- Server-rendered instant-analysis reports;
- Traceable status, progress, and failure information.

### 4. Multiple LLM profiles, model discovery, and endpoint management

Added `backend/app/services/llm/config_profiles.py`, `model_discovery.py`, and `reasoning_policy.py`:

- Multiple LLM profiles;
- Private profiles and admin-controlled public profiles;
- Per-user default profile selection;
- Automatic model discovery from the configured provider;
- Editable endpoint allowlists;
- OpenAI-compatible URL normalization, including `/v1` handling;
- Reasoning effort and historical reasoning-content replay policies;
- Ollama support through its OpenAI-compatible API;
- Per-task adapter isolation and structured endpoint-policy diagnostics.

### 5. Administrator Runtime Monitor

Added `backend/app/services/runtime_monitor.py`, `backend/app/api/v1/endpoints/runtime.py`, and the Runtime Monitor UI:

- Queue depth, wait time, Worker leases, and active tasks;
- Managed sandbox and service container status, resource usage, and trends;
- PostgreSQL health checks;
- Clearly distinguishes containers managed by DEEPAUDIT from other containers;
- Admin controls for managed containers;
- Runtime snapshot, overview, trends, and automatic refresh.

### 6. Unified log center and audit logs

Added `backend/app/services/log_center.py`, `log_retention.py`, `backend/app/api/v1/endpoints/logs.py`, and the log-center UI:

- API, model-call, sandbox, task, authentication, and administrative-operation logs;
- Filtering by level, module, user, task, and time range;
- Secret and token redaction;
- Before/after configuration diffs;
- Export and retention cleanup;
- Request IDs, source IP, and User-Agent context.

### 7. Server-rendered reports, report jobs, and finding translation

Added `reports.py`, `report_html.py`, `report_jobs.py`, `finding_translation.py`, and `report_options.py` under `backend/app/services/`:

- Server-side Markdown, JSON, HTML, and PDF report generation;
- Shared export options for snippets, remediation, metadata, and compact output;
- Asynchronous report jobs that do not block audit execution;
- Consistent report filenames and browser downloads;
- Cached finding-field translation;
- UI-language-aware report rendering;
- CNY cost estimates and token-usage reporting.

### 8. Accounts, registration approval, and RBAC

- Username/employee-ID login;
- Optional email addresses;
- Public-registration switch and registration approval states;
- Default admin bootstrap when no admin exists;
- Forced password change after first login;
- Admin password-reset command and container command;
- Session invalidation after disabling or demoting an account;
- Unique project memberships, member search, and candidate lookup;
- Task creator/project/system-admin visibility rules.

### 9. VulnGym evaluation harness

Added `backend/eval/vulngym.py` and its tests:

- Evaluates DeepAudit engine modes against Tencent VulnGym;
- Supports `standard`, `deep_joern`, and `deep_codeql`;
- Filters by advisory, snapshot, and engine;
- Supports a maximum slice cap for bounded-cost runs;
- Maps DeepAudit findings onto VulnGym's endpoint-oriented schema;
- Uses the official VulnGym evaluator for advisory and entry recall;
- Writes JSON and Markdown reports.

### 10. Curated Java security rule pack

Added rules under `docker/sandbox/rules/semgrep/java/deepaudit/`, covering:

- Fastjson untrusted parsing;
- Freemarker and Velocity untrusted templates;
- Hardcoded JDBC credentials;
- User input passed to Log4j;
- Multipart original-filename path handling;
- MyBatis `${}` injection in XML and annotations;
- Untrusted OXM unmarshalling;
- Sensitive header output;
- Session attribute-name and attribute-value injection;
- Hardcoded Shiro keys;
- Spring controller/model-view injection;
- Untrusted `System.setProperty` values;
- Untrusted file deletion;
- Weak RSA key sizes;
- Unsafe XStream `fromXML` deserialization.

---

## Enhanced capabilities

### 1. Unified task model

- All audit workflows now use `AgentTask`;
- Removed legacy `audit_tasks`, `audit_issues`, legacy endpoints, and legacy pages;
- Unified task parameters: `analysis_mode`, `engine_mode`, `audit_profile`, `target_files`, `exclude_patterns`, `token_budget`, and `timeout_seconds`;
- Explicit task-run outcomes;
- Content-addressed context artifacts that are referenced instead of duplicated inline;
- Incremental persistence for events, checkpoints, and blackboard updates.

### 2. Source-snippet anchoring and upgraded HardGate

Added deterministic source anchoring in `hard_gate.py`:

- Exact normalized line matching in the claimed file;
- Exact lexer-token subsequence matching that ignores indentation, spacing, and comments while preserving strings and operators;
- Symbol-based disambiguation for repeated snippets;
- Unique cross-file relocation within slice target files;
- Existing local `±3`-line repair retained;
- Ambiguous matches are never guessed silently;
- HardGate validation runs again after anchoring;
- Original and anchored locations are stored separately for diagnostics and metrics;
- Failure responses include candidate locations for the Hunter;
- Models cannot forge server-side anchor metadata.

### 3. Runtime, context, and resilience

- Content-addressed context artifacts;
- Incremental event journal;
- Task-level caching to avoid repeated indexing and analysis;
- Runtime SSE adapter;
- Stable prompt prefixes, bounded tool previews, artifact pagination, and history compaction;
- Better coordination among token budgets, phase budgets, and checkpoint recovery;
- More consistent Critic/Verifier state after resume;
- Better Hunter/Critic/Verifier interruption, timeout, and error classification.

### 4. Joern and CodeQL deep engines

- Upgraded Joern to v4.0.721 platform archives;
- Optional `DOWNLOAD_PROXY` for build-time downloads;
- Explicit Joern result sentinels that ignore non-JSON diagnostic output;
- Executable tmpfs support for Joern JNI;
- CodeQL resource scaling and query-pack permission fixes;
- Better stage and reason diagnostics for deep-engine failures;
- Configurable sandbox memory, CPU, and process limits.

### 5. Model-service security

- Public model profiles are admin-managed;
- Private and public profiles are isolated;
- Deployment-level and admin-editable model endpoint allowlists;
- Safe normalization of OpenAI-compatible URLs;
- Ollama through the OpenAI-compatible API;
- Per-task LLM adapter isolation;
- Structured endpoint-policy errors and model-test diagnostics;
- Secret redaction in request, export, and configuration logs.

### 6. Projects, tasks, and frontend

- Redesigned dashboard, project management, task list, Agent workbench, settings, rules, and prompt pages;
- Project cards show task count, finding count, and average quality score;
- Searchable and paginated task/project views;
- Project detail tabs for tasks, findings, reports, and members;
- System theme by default and Inter / JetBrains Mono typography;
- Generated TypeScript API types from OpenAPI;
- Improved error pages, backend-offline detection, autofilled login submission, and dark/light contrast;
- Unified history, logs, report export, and settings layouts.

### 7. Resource and concurrency governance

- Total Worker concurrency and reserved interactive capacity;
- Independent queueing for instant analysis, file scans, and Agent audits;
- Per-resource concurrency slots;
- Per-model-profile concurrency limits;
- Retention cleanup for tasks, events, checkpoints, and logs;
- Configurable DB pools, health checks, Worker leases, and shutdown timeouts.

---

## Bugs fixed

### Task and Worker fixes

- Task deletion now cascades to runs, events, checkpoints, and context artifacts;
- Deleting an active queued task no longer corrupts Worker leases;
- Worker instance IDs now use 64-bit storage;
- Expired leases and Worker crashes can recover tasks;
- Cancelled tasks no longer continue running in the background;
- Scanner cancellation is handled during database refresh;
- Instant-analysis deletion is restricted to terminal records;
- Fixed recovery conflicts between automatic retries and manual resume.

### ZIP, archive, and deployment fixes

- Prevented ZIP extraction from following symlinks;
- Skipped FIFOs, devices, sockets, and other special entries;
- Added per-file, extracted-total, entry-count, and compression-ratio quotas;
- Security checks now run before skip rules, preventing path-traversal and malicious-file bypasses;
- Empty collapsed ZIP workspaces are rejected correctly;
- CRLF line endings no longer break Docker entrypoint scripts;
- Added backend and dependency healthchecks.

### LLM and API fixes

- Fixed OpenAI-compatible Base URL trailing-slash and missing/duplicated `/v1` issues;
- Fixed Ollama protocol compatibility;
- Improved model-test error diagnostics;
- Prevented non-admins from modifying public model profiles;
- Clarified generic versus provider-specific API-key precedence;
- Added backend-offline detection and clearer API errors.

### Authentication, RBAC, and project fixes

- Enforced unique project memberships;
- Fixed member lookup, candidate search, and role display inconsistencies;
- Aligned task visibility with project membership permissions;
- Invalidated sessions after disabling or demoting users;
- Invalidated sessions after admin password resets;
- Fixed bootstrap-admin, password-expiry, and forced-password-change state handling;
- Fixed compatibility issues across public registration, username/employee-ID login, and optional email.

### Audit-engine fixes

- Fixed valid findings being dropped when model-generated line numbers drifted;
- Fixed ambiguous repeated snippets and cross-file evidence being attached to the wrong file;
- Split oversized Architect-proposed slices to respect signal/file limits;
- Improved triage diagnostics and bulk signal triage;
- Fixed custom rule defaults being ignored;
- Added authorization around rule and prompt snapshots;
- Disambiguated OSV advisories during normalization;
- Fixed Joern JSON parsing when diagnostic lines appear between results;
- Fixed Joern JNI loading under strict tmpfs permissions;
- Fixed CodeQL memory/resource and query-pack permission issues;
- Fixed state inconsistencies across resume, checkpoints, and context compaction.

### Reporting, logging, and UI fixes

- Added a headless-browser fallback when WeasyPrint system libraries are unavailable;
- Unified report options, filenames, and formatting across clients;
- Aligned report language with the active UI language;
- Removed client-side re-rendering drift for server-rendered reports;
- Added a unified log center for audit, model, and sandbox logs;
- Fixed dark/light contrast, chart clipping, toast placement, and duplicate error-page reloads;
- Fixed login autofill submission reliability.

---

## Architecture

<img src="docs/assets/README-show/architecture.svg" alt="DEEPAUDIT v5.0.0 core audit engine architecture" width="100%">

*Core audit-engine architecture. The production PostgreSQL task queue, standalone Worker, Runtime Monitor, and Log Center are described in the deployment architecture below.*


```text
React + TypeScript frontend
        │
        ▼
FastAPI API (auth / projects / tasks / SSE / reports / logs / runtime monitor)
        │
        ├──────────────► Redis (events / cancellation / runtime notifications)
        │
        ├──────────────► PostgreSQL (users / projects / findings / task queue / leases / events / checkpoints)
        │
        ▼
Worker process (queue consumption / lease renewal / retries / retention / sandbox cleanup)
        │
        ▼
Audit Engine v2
  ├─ Layer A: Tree-sitter / FTS5 / call graph / LSP / offline SAST
  ├─ Layer B: optional Joern CPG / CodeQL
  ├─ Multi-Agent: Baseline → Architect → Hunt → Critic → Verifier → Report
  ├─ HardGate: source anchoring + lexical/token validation + evidence-chain checks
  └─ Sandbox: Docker isolation / no network / non-root / resource limits
        │
        ▼
Reports (Markdown / JSON / HTML / PDF), Runtime Monitor, Log Center
```

Key modules:

| Path | Responsibility |
| --- | --- |
| `backend/app/worker.py` | Worker entry, concurrency slots, lease renewal, cleanup loops |
| `backend/app/services/task_queue.py` | PostgreSQL queue, leases, priorities, resource slots |
| `backend/app/services/instant_analysis.py` | Queued and persistent instant analysis |
| `backend/app/services/audit_engine/` | Audit engine, agents, tools, sandbox, blackboard, persistence |
| `backend/app/services/audit_engine/fast_scan.py` | File-level fast scan |
| `backend/app/services/llm/` | Profiles, adapters, model discovery, caching, reasoning policy |
| `backend/app/services/runtime_monitor.py` | Runtime monitoring and container controls |
| `backend/app/services/log_center.py` | Unified log center and audit logs |
| `backend/app/services/report_jobs.py` | Asynchronous report generation |
| `backend/eval/vulngym.py` | VulnGym evaluation harness |
| `frontend/src/` | React frontend, workbench, admin pages, monitoring, reports |

---

## Quick start

### Requirements

- Python 3.11+
- [uv](https://docs.astral.sh/uv/)
- Node.js 20+ and pnpm
- Docker and Docker Compose
- PostgreSQL 15 (included in Compose)
- Redis 7 (included in Compose)

### Option 1: Alibaba Cloud ACR Prebuilt Images (Recommended)

For prebuilt deployments, only Docker and Docker Compose are required. The images below are **linux/amd64** and the ACR repositories are publicly readable:

```bash
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-backend:5.0.0
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-frontend:5.0.0
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:5.0.0
```

Pull language extensions as needed:

```bash
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:jvm-go-5.0.0
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:native-5.0.0
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:deep-5.0.0
```

`deep-5.0.0` includes Joern only. CodeQL must be built locally with `--with-codeql` under its license.

Start with the production manifest:

```bash
curl -fsSL https://raw.githubusercontent.com/liukun03/DeepAudit/master/docker-compose.prod.yml -o docker-compose.prod.yml
# Set SECRET_KEY, admin bootstrap variables, and LLM configuration first
docker compose -f docker-compose.prod.yml up -d
```

Both `docker-compose.prod.yml` and `docker-compose.prod.cn.yml` point to the ACR `5.0.0` images above.

### Option 2: Clone Source and Build with Docker Compose

```bash
git clone https://github.com/liukun03/DeepAudit.git
cd DeepAudit
cp backend/env.example backend/.env
```

Set at least the following in `backend/.env`:

```dotenv
SECRET_KEY=<persistent key generated by openssl rand -hex 32>
LLM_PROVIDER=openai
LLM_MODEL=<model id>
LLM_API_KEY=<model API key>
```

Start the stack:

```bash
docker compose up -d --build
docker compose ps -a
```

- Frontend: `http://localhost:3000`
- Backend API: `http://localhost:8000`

Health checks:

```bash
curl http://localhost:8000/health
curl http://localhost:8000/health/ready
```

If no `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` are configured and no admin exists, the first start creates:

- Username: `admin`
- Initial password: `Admin@12345678`

Change it immediately after the first login. For production, configure both bootstrap variables and set `PUBLIC_REGISTRATION_ENABLED=false`.

### Option 3: Local Source Development

1. Start infrastructure:

```bash
docker compose up -d db redis
```

2. Build the base sandbox image:

```bash
bash docker/sandbox/build.sh base
```

3. Start the backend:

```bash
cd backend
uv sync
uv run alembic upgrade head
uv run uvicorn app.main:app --reload
```

4. Start the frontend in another terminal:

```bash
cd frontend
pnpm install
pnpm dev
```

### Production deployment

Production Compose uses the Alibaba Cloud ACR images `deepaudit-backend:5.0.0`, `deepaudit-frontend:5.0.0`, and `deepaudit-sandbox:5.0.0` (linux/amd64) with dedicated `db-migrate`, `backend`, `worker`, and `frontend` services. The API runs with `RUN_MIGRATIONS=false`; migrations run in `db-migrate`, and the Worker consumes queued tasks. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for details.

---

## Key configuration

The template is `backend/env.example`; the complete reference is [docs/CONFIGURATION.md](docs/CONFIGURATION.md).

### Task execution

```dotenv
TASK_EXECUTION_MODE=queue
WORKER_CONCURRENCY=2
WORKER_INTERACTIVE_CONCURRENCY=1
WORKER_MAX_ATTEMPTS=2
WORKER_LEASE_SECONDS=120
WORKER_SHUTDOWN_TIMEOUT_SECONDS=45
```

### Models

```dotenv
LLM_PROVIDER=openrouter
LLM_MODEL=deepseek/deepseek-v4.1-flash-1017
LLM_API_KEY=
OPENROUTER_API_KEY=
LLM_BASE_URL=https://openrouter.ai/api/v1
MODEL_ALLOWED_ENDPOINTS=
LLM_REASONING_EFFORT=high
```

### Cost and retention

```dotenv
USD_TO_CNY_RATE=7.2
TASK_EVENT_RETENTION_DAYS=0
TASK_CHECKPOINT_RETENTION_DAYS=0
TASK_RETENTION_INTERVAL_SECONDS=3600
```

### Sandbox resources

Sandboxes are fixed to no network, non-root execution, dropped capabilities, and no privilege escalation. Memory, CPU, and process limits are configured in **System Settings → Runtime & Resources → Sandbox Resource Limits** and apply to newly started tasks.

---

## Tests and verification

### Backend

```bash
cd backend
uv sync
uv run pytest tests/audit_engine/ tests/test_security_regressions.py -q
```

### Frontend

```bash
cd frontend
pnpm install
pnpm test
pnpm build
```

### Lint and formatting

```bash
cd backend
uv run ruff check app tests
uv run ruff format --check app tests

cd ../frontend
pnpm lint
pnpm type-check
```

---

## Upgrade notes

1. **Back up PostgreSQL and uploaded files before upgrading to v5.**
2. Migration `026_drop_legacy_audit_tables` removes `audit_tasks` and `audit_issues`; legacy task APIs and pages are gone. Export any required historical records first.
3. Production deployments must run a separate `worker` service and a one-shot `db-migrate` job.
4. Existing deployments must keep the same `SECRET_KEY`; changing it invalidates sessions and saved encrypted credentials.
5. API, Worker, and migration containers must use the same database, Redis password, and `SECRET_KEY`.
6. Sandbox images now use the `deepaudit/sandbox-*` naming scheme; rebuild or reprepare base and language-extension images after upgrading.
7. Legacy v3 Agent tasks remain available read-only; new features apply to v2 engine tasks.

---

## Documentation

- [System Architecture](docs/ARCHITECTURE.md)
- [Agent Audit Architecture](docs/AGENT_AUDIT_ARCHITECTURE.md)
- [Agent Audit Guide](docs/AGENT_AUDIT.md)
- [Analysis Engine Overview](docs/ANALYSIS_ENGINE_OVERVIEW.md)
- [Deployment Guide](docs/DEPLOYMENT.md)
- [Configuration](docs/CONFIGURATION.md)
- [LLM Providers](docs/LLM_PROVIDERS.md)
- [Security Tools and Sandboxes](docs/SECURITY_TOOLS_SETUP.md)
- [FAQ](docs/FAQ.md)

---

## License and attribution

This project is developed on top of [lintsinghua/DeepAudit](https://github.com/lintsinghua/DeepAudit). All rights to the original work remain with its author and contributors. The additions, enhancements, fixes, and documentation in this repository are released under [AGPL-3.0](LICENSE).

Use DeepAudit only for lawful security research, code review, and authorized testing, and comply with the original project's license and disclaimer.
