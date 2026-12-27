"""Lightweight file-by-file scan runner for small changes and small projects."""

from __future__ import annotations

import asyncio
import logging
import os
import posixpath
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import is_queue_execution_mode
from app.core.encryption import decrypt_sensitive_data
from app.models.agent_task import (
    AgentEvent,
    AgentFinding,
    AgentTask,
    AgentTaskPhase,
    AgentTaskRun,
    AgentTaskStatus,
    AgentTreeNode,
    AnalysisMode,
    AuditSlice,
    FindingStatus,
    VerificationTier,
)
from app.models.project import Project
from app.services.git_ssh_service import GitSSHOperations
from app.services.llm import LLMService
from app.services.llm.service import OutputLimitError
from app.services.log_center import record_task_log
from app.services.realtime import TaskEventPublisher, get_broker
from app.utils.file_extensions import get_language_from_path, is_text_file
from app.utils.file_path_filters import should_exclude
from app.utils.repo_utils import repository_token

from .agents.orchestrator import TaskCompleteEvent
from .persistence import (
    _authorized_worker_project,
    _cancel_events,
    _load_user_config_bundle,
    persist_runtime_event,
    worker_identity,
)
from .runtime import RuntimeEvent, TaskEventBus
from .runtime.sse import runtime_event_to_sse_dict
from .workspace_loader import cleanup_workspace, load_project_workspace

logger = logging.getLogger(__name__)

_VALID_SEVERITIES = {"critical", "high", "medium", "low", "info"}


def _source_position(value: Any, maximum: int = 2**31 - 1) -> int | None:
    if isinstance(value, str):
        value = value.strip()
        if len(value) > 10 or not value.isascii() or not value.isdecimal():
            return None
        value = int(value)
    return value if type(value) is int and 1 <= value <= maximum else None


def _normalize_rel(path: str) -> str:
    return posixpath.normpath(path.replace("\\", "/"))


def _collect_files(root: Path, task: AgentTask) -> list[str]:
    from app.core.config import settings

    exclude_patterns = [str(item) for item in (task.exclude_patterns or [])]
    max_file_bytes = int(settings.MAX_FILE_SIZE_BYTES)
    files: list[str] = []
    if task.target_files:
        root_resolved = root.resolve()
        for raw in task.target_files:
            rel = _normalize_rel(str(raw)).lstrip("/")
            if not rel or rel == "." or rel == ".." or rel.startswith("../"):
                continue
            path = (root_resolved / rel).resolve()
            try:
                path.relative_to(root_resolved)
            except ValueError:
                continue
            if not path.is_file() or not is_text_file(rel):
                continue
            if should_exclude(rel, exclude_patterns):
                continue
            if path.stat().st_size > max_file_bytes:
                continue
            files.append(rel)
    else:
        for current, dirs, names in os.walk(root):
            rel_dir = Path(current).relative_to(root).as_posix()
            dirs[:] = sorted(
                d
                for d in dirs
                if not should_exclude(
                    posixpath.join(rel_dir, d) + "/" if rel_dir != "." else d + "/",
                    exclude_patterns,
                )
            )
            for name in sorted(names):
                rel = name if rel_dir == "." else posixpath.join(rel_dir, name)
                if not is_text_file(rel) or should_exclude(rel, exclude_patterns):
                    continue
                path = Path(current) / name
                try:
                    if path.stat().st_size > max_file_bytes:
                        continue
                except OSError:
                    continue
                files.append(rel)
    max_files = int(getattr(settings, "MAX_ANALYZE_FILES", 0) or 0)
    if max_files > 0:
        files = files[:max_files]
    return list(dict.fromkeys(files))


def _finding_from_issue(
    *, task_id: str, slice_id: str | None, file_path: str, issue: dict[str, Any]
) -> AgentFinding | None:
    if not isinstance(issue, dict):
        return None
    title = str(issue.get("title") or issue.get("message") or "").strip()[:500]
    if not title:
        title = f"{file_path} finding"
    severity_raw = str(issue.get("severity") or "medium").lower()
    severity = severity_raw if severity_raw in _VALID_SEVERITIES else "medium"
    line = _source_position(issue.get("line"))
    column = _source_position(issue.get("column"))
    issue_type = str(issue.get("type") or issue.get("issue_type") or "other").lower()[:100]
    vulnerability_type = (
        issue_type
        if issue_type not in {"security", "bug", "performance", "style", "maintainability"}
        else issue_type
    )
    if vulnerability_type == "security":
        vulnerability_type = "other"
    description = issue.get("description")
    code_snippet = issue.get("code_snippet")
    suggestion = issue.get("suggestion")
    finding = AgentFinding(
        id=str(uuid4()),
        task_id=task_id,
        slice_id=slice_id,
        vulnerability_type=vulnerability_type or "other",
        severity=severity,
        title=title,
        description=_clean(description),
        file_path=file_path[:500],
        line_start=line,
        line_end=line,
        column_start=column,
        code_snippet=_clean(code_snippet),
        status=FindingStatus.NEW,
        is_verified=False,
        verification_tier=VerificationTier.UNVERIFIED,
        critic_verdict=None,
        suggestion=_clean(suggestion),
        matched_rule_code=str(issue.get("rule_code") or "")[:100] or None,
        finding_metadata={
            "scan_mode": AnalysisMode.FILE_SCAN,
            "rule_code": issue.get("rule_code"),
        },
        tags=["file_scan"],
    )
    finding.fingerprint = finding.generate_fingerprint()
    return finding


def _clean(value: Any) -> str | None:
    if value is None:
        return None
    return str(value).replace("\x00", "")


async def _analyze_content(analyze, code: str, language: str, pace) -> dict[str, Any]:
    async def run(text: str) -> dict[str, Any]:
        await pace()
        return await analyze(text, language)

    try:
        return await run(code)
    except OutputLimitError:
        lines = code.split("\n")
        midpoint = len(lines) // 2
        if not midpoint:
            raise
        first = await run("\n".join(lines[:midpoint]))
        second = await run("\n".join(lines[midpoint:]))
        issues = list(first.get("issues") or [])
        for issue in second.get("issues") or []:
            if isinstance(issue, dict):
                item = dict(issue)
                line = _source_position(item.get("line"))
                item["line"] = line + midpoint if line else None
                issues.append(item)
        merged: dict[str, Any] = {"issues": issues}
        scores = [
            float(part["quality_score"])
            for part in (first, second)
            if isinstance(part.get("quality_score"), (int, float))
        ]
        if scores:
            merged["quality_score"] = sum(scores) / len(scores)
        return merged


async def run_file_scan_task(
    task_id: str,
    session_factory: Callable,
    *,
    workspace_loader: Callable | None = None,
    cancel_event: asyncio.Event | None = None,
) -> None:
    """Execute one file-scan AgentTask: one bounded LLM pass per selected file."""
    run_id = str(uuid4())
    cancel = cancel_event if cancel_event is not None else asyncio.Event()
    _cancel_events[task_id] = cancel
    realtime_publisher = (
        TaskEventPublisher(get_broker(), task_id) if is_queue_execution_mode() else None
    )
    bus: TaskEventBus | None = None
    llm_service: LLMService | None = None
    started = datetime.now(UTC)

    async def emit(kind: str, message: str = "", **payload):
        if bus is not None:
            await bus.publish(
                RuntimeEvent(
                    task_id=task_id,
                    agent_id="orchestrator",
                    agent_role="orchestrator",
                    phase="analysis",
                    event_type=kind,
                    message=message,
                    payload=payload,
                )
            )

    try:
        async with session_factory() as db:
            task = await db.get(AgentTask, task_id, with_for_update=True)
            if task is None or task.status in {
                AgentTaskStatus.COMPLETED,
                AgentTaskStatus.FAILED,
                AgentTaskStatus.CANCELLED,
            }:
                return
            project, is_admin = await _authorized_worker_project(
                db, task.project_id, task.created_by
            )
            identity = worker_identity()
            plan = dict(task.audit_plan or {})
            plan.update(
                {
                    **identity,
                    "run_id": run_id,
                    "run_started_at": started.isoformat(),
                    "active_duration_ms": 0,
                }
            )
            task.audit_plan = plan
            task.status = AgentTaskStatus.RUNNING
            task.current_phase = AgentTaskPhase.ANALYSIS
            task.current_step = "file_scan"
            task.error_message = None
            task.completed_at = None
            if await db.get(AgentTaskRun, run_id) is None:
                db.add(
                    AgentTaskRun(
                        id=run_id,
                        task_id=task_id,
                        worker_instance=identity["worker_instance"],
                        worker_pid=identity["worker_pid"],
                        status="running",
                        started_at=started,
                    )
                )
            last_sequence = await db.scalar(
                select(func.max(AgentEvent.sequence)).where(AgentEvent.task_id == task_id)
            )
            created_by = task.created_by
            llm_config_id = task.llm_config_id
            branch_name = task.branch_name
            await db.commit()
            await record_task_log(
                task=task,
                action="task.started",
                extra={"engine_mode": task.engine_mode, "resume": False},
                session_factory=session_factory,
            )

        user_bundle = await _load_user_config_bundle(session_factory, created_by, llm_config_id)
        other_cfg = user_bundle.get("otherConfig", {}) or {}
        ssh_private_key = None
        if project.repository_type == "gitblit" and GitSSHOperations.is_ssh_url(
            project.repository_url or ""
        ):
            ssh_private_key = decrypt_sensitive_data(other_cfg.get("sshPrivateKey", ""))

        async def publish_live(event: RuntimeEvent) -> None:
            await persist_runtime_event(session_factory, event)
            if realtime_publisher is not None:
                realtime_publisher.enqueue(runtime_event_to_sse_dict(event))

        bus = TaskEventBus(task_id, sink=publish_live, initial_sequence=last_sequence or 0)

        async def default_loader(target_project: Project, target_task_id: str, **kwargs):
            del target_task_id, kwargs
            return await load_project_workspace(
                target_project,
                task_id,
                branch_name=branch_name,
                github_token=repository_token("github", other_cfg, is_superuser=is_admin),
                gitlab_token=repository_token("gitlab", other_cfg, is_superuser=is_admin),
                gitea_token=repository_token("gitea", other_cfg, is_superuser=is_admin),
                bitbucket_token=repository_token("bitbucket", other_cfg, is_superuser=is_admin),
                gitblit_token=repository_token("gitblit", other_cfg, is_superuser=is_admin),
                ssh_private_key=ssh_private_key,
                cancel_check=cancel.is_set,
                workspace_id=run_id,
            )

        loader = workspace_loader or default_loader
        workspace = await loader(project, task_id)
        root = Path(workspace)
        files = _collect_files(root, task)

        async with session_factory() as db:
            await db.execute(delete(AgentFinding).where(AgentFinding.task_id == task_id))
            existing_slice_ids = (
                await db.scalars(select(AuditSlice.id).where(AuditSlice.task_id == task_id))
            ).all()
            if existing_slice_ids:
                await db.execute(delete(AuditSlice).where(AuditSlice.id.in_(existing_slice_ids)))
            slices: list[AuditSlice] = []
            slice_map: dict[str, str] = {}
            for rel in files:
                slice_row = AuditSlice(
                    id=str(uuid4()),
                    task_id=task_id,
                    slice_key=rel[:255],
                    slice_type="file_scan",
                    title=rel[:500],
                    priority="P1",
                    target_files=[rel],
                    status="pending",
                )
                slices.append(slice_row)
                slice_map[rel] = slice_row.id
            db.add_all(slices)
            task = await db.get(AgentTask, task_id)
            task.total_files = len(files)
            task.indexed_files = len(files)
            task.analyzed_files = 0
            task.slices_total = len(files)
            task.slices_completed = 0
            task.findings_count = 0
            task.verified_count = 0
            task.false_positive_count = 0
            task.critical_count = task.high_count = task.medium_count = task.low_count = 0
            node = await db.scalar(
                select(AgentTreeNode).where(
                    AgentTreeNode.task_id == task_id, AgentTreeNode.agent_id == "orchestrator"
                )
            )
            if node is None:
                node = AgentTreeNode(
                    task_id=task_id,
                    agent_id="orchestrator",
                    agent_name="File Scan",
                    agent_type="orchestrator",
                    role="orchestrator",
                )
                db.add(node)
            node.status = "running"
            node.duration_ms = 0
            await db.commit()

        await emit("agent_start", f"File scan started for {len(files)} file(s)")

        if task.rule_set_id or task.prompt_template_id:
            async with session_factory() as db:
                analyze = await llm_service_prepare(
                    db, user_bundle, task.rule_set_id, task.prompt_template_id, task=task
                )
            llm_service = analyze.pop("_service")
            analyzer = analyze["analyzer"]
        else:
            llm_service = LLMService(user_config=user_bundle)
            llm_service.log_context = {
                "task_id": task_id,
                "user_id": created_by,
                "purpose": "file_scan",
            }
            analyzer = llm_service.analyze_code

        concurrency = max(1, min(int(task.max_concurrency or 6), 16))
        semaphore = asyncio.Semaphore(concurrency)
        gap_seconds = max(0.0, float(other_cfg.get("llmGapMs", 0) or 0) / 1000)

        async def empty_pace():
            return None

        pace_lock = asyncio.Lock()
        next_start = 0.0
        clock = asyncio.get_running_loop().time

        async def pace():
            nonlocal next_start
            if gap_seconds <= 0:
                return
            async with pace_lock:
                delay = next_start - clock()
                if delay > 0:
                    await asyncio.sleep(delay)
                next_start = clock() + gap_seconds

        findings_written: list[AgentFinding] = []
        fingerprints: set[str] = set()
        succeeded_files = failed_files = 0
        quality_scores: list[float] = []
        last_error = ""
        completed_count = 0
        db_lock = asyncio.Lock()

        async def scan_one(rel: str) -> None:
            nonlocal succeeded_files, failed_files, last_error, completed_count
            if cancel.is_set():
                raise asyncio.CancelledError
            slice_id = slice_map[rel]
            path = root / rel
            language = get_language_from_path(rel)
            try:
                content = await asyncio.to_thread(path.read_text, errors="replace")
                result = await _analyze_content(analyzer, content, language, pace)
                issues = result.get("issues") if isinstance(result, dict) else None
                score = result.get("quality_score") if isinstance(result, dict) else None
                if cancel.is_set():
                    raise asyncio.CancelledError
                created: list[AgentFinding] = []
                for issue in issues or []:
                    if not isinstance(issue, dict):
                        continue
                    finding = _finding_from_issue(
                        task_id=task_id, slice_id=slice_id, file_path=rel, issue=issue
                    )
                    if finding is None:
                        continue
                    if finding.fingerprint in fingerprints:
                        continue
                    fingerprints.add(finding.fingerprint)
                    created.append(finding)
                async with db_lock:
                    async with session_factory() as db:
                        slice_row = await db.get(AuditSlice, slice_id)
                        if slice_row is not None:
                            slice_row.status = "completed"
                            slice_row.findings_count = len(created)
                            slice_row.completed_at = datetime.now(UTC)
                        for finding in created:
                            db.add(finding)
                            findings_written.append(finding)
                        task_row = await db.get(AgentTask, task_id)
                        if task_row is not None:
                            completed_count += 1
                            task_row.analyzed_files = completed_count
                            task_row.slices_completed = completed_count
                            task_row.findings_count = len(findings_written)
                        await db.commit()
                    succeeded_files += 1
                    if isinstance(score, (int, float)):
                        quality_scores.append(float(score))
                    await emit(
                        "progress",
                        f"Scanned {rel}: {len(created)} issue(s)",
                        file=rel,
                        issues=len(created),
                    )
            except (asyncio.CancelledError, GeneratorExit):
                raise
            except Exception as exc:
                logger.warning("File scan failed for %s in task %s: %s", rel, task_id, exc)
                failed_files += 1
                last_error = str(exc) or type(exc).__name__
                async with db_lock:
                    async with session_factory() as db:
                        slice_row = await db.get(AuditSlice, slice_id)
                        if slice_row is not None:
                            slice_row.status = "failed"
                            slice_row.completed_at = datetime.now(UTC)
                        task_row = await db.get(AgentTask, task_id)
                        if task_row is not None:
                            completed_count += 1
                            task_row.analyzed_files = completed_count
                            task_row.slices_completed = completed_count
                        await db.commit()
                await emit("warning", f"File scan failed for {rel}: {last_error}", file=rel)

        async def bounded_scan(rel: str) -> None:
            async with semaphore:
                await scan_one(rel)

        try:
            await asyncio.gather(*(bounded_scan(rel) for rel in files))
        except asyncio.CancelledError:
            cancel.set()
            raise

        async with db_lock:
            async with session_factory() as db:
                task_row = await db.get(AgentTask, task_id)
                cancelled = cancel.is_set() or (
                    task_row is not None and task_row.status == AgentTaskStatus.CANCELLED
                )
                if task_row is None:
                    return
                if cancelled:
                    status = AgentTaskStatus.CANCELLED
                    outcome = "cancelled"
                elif files and failed_files == len(files) and succeeded_files == 0:
                    status = AgentTaskStatus.FAILED
                    outcome = "failed"
                elif failed_files:
                    status = AgentTaskStatus.COMPLETED
                    outcome = "partial"
                else:
                    status = AgentTaskStatus.COMPLETED
                    outcome = "completed"
                task_row.status = status
                task_row.current_phase = AgentTaskPhase.REPORTING
                task_row.current_step = "file_scan"
                task_row.completed_at = datetime.now(UTC)
                if status == AgentTaskStatus.COMPLETED:
                    task_row.error_message = (
                        f"{failed_files} 个文件扫描失败，最近错误：{last_error}"
                        if failed_files
                        else None
                    )
                elif status == AgentTaskStatus.FAILED:
                    task_row.error_message = last_error or "文件扫描失败"
                severity_counts = {"critical": 0, "high": 0, "medium": 0, "low": 0}
                for finding in findings_written:
                    if finding.severity in severity_counts:
                        severity_counts[finding.severity] += 1
                task_row.critical_count = severity_counts["critical"]
                task_row.high_count = severity_counts["high"]
                task_row.medium_count = severity_counts["medium"]
                task_row.low_count = severity_counts["low"]
                task_row.findings_count = len(findings_written)
                if quality_scores:
                    avg_quality = sum(quality_scores) / len(quality_scores)
                    task_row.quality_score = avg_quality
                    task_row.security_score = avg_quality
                plan = dict(task_row.audit_plan or {})
                plan["active_duration_ms"] = int(
                    (datetime.now(UTC) - started).total_seconds() * 1000
                )
                task_row.audit_plan = plan
                node = await db.scalar(
                    select(AgentTreeNode).where(
                        AgentTreeNode.task_id == task_id, AgentTreeNode.agent_id == "orchestrator"
                    )
                )
                if node is not None:
                    node.status = (
                        "completed"
                        if status == AgentTaskStatus.COMPLETED
                        else "cancelled"
                        if status == AgentTaskStatus.CANCELLED
                        else "failed"
                    )
                    node.duration_ms = plan["active_duration_ms"]
                    node.findings_count = len(findings_written)
                    node.result_summary = (
                        f"{len(findings_written)} finding(s) from {len(files)} file(s)"
                    )
                run_row = await db.get(AgentTaskRun, run_id)
                if run_row is not None:
                    run_row.status = outcome
                    run_row.outcome = outcome
                    run_row.finished_at = task_row.completed_at
                    run_row.active_duration_ms = plan["active_duration_ms"]
                await db.commit()
                if status == AgentTaskStatus.COMPLETED:
                    await record_task_log(
                        task=task_row,
                        action="task.completed",
                        extra={
                            "outcome": outcome,
                            "findings_count": len(findings_written),
                            "scanned_files": len(files),
                            "failed_files": failed_files,
                            "duration_ms": plan["active_duration_ms"],
                            "error": task_row.error_message,
                        },
                        session_factory=session_factory,
                    )
                elif status == AgentTaskStatus.FAILED:
                    await record_task_log(
                        task=task_row,
                        action="task.failed",
                        level="error",
                        success=False,
                        extra={
                            "outcome": outcome,
                            "error": task_row.error_message,
                            "duration_ms": plan["active_duration_ms"],
                        },
                        session_factory=session_factory,
                    )
                elif status == AgentTaskStatus.CANCELLED:
                    await record_task_log(
                        task=task_row,
                        action="task.cancelled",
                        level="warning",
                        success=False,
                        extra={"outcome": outcome, "duration_ms": plan["active_duration_ms"]},
                        session_factory=session_factory,
                    )
        if status == AgentTaskStatus.COMPLETED:
            await emit("agent_complete", f"File scan completed: {len(findings_written)} finding(s)")
        elif status == AgentTaskStatus.FAILED:
            await emit("error", last_error or "File scan failed", status="failed")
        elif status == AgentTaskStatus.CANCELLED:
            await emit("error", "File scan cancelled", status="cancelled")
        if bus is not None:
            await bus.publish(
                TaskCompleteEvent(
                    task_id=task_id,
                    agent_id="orchestrator",
                    agent_role="orchestrator",
                    phase="reporting",
                    message=f"File scan {outcome}",
                    payload={"status": outcome},
                )
            )
    except asyncio.CancelledError:
        async with session_factory() as db:
            task_row = await db.get(AgentTask, task_id)
            if task_row is not None:
                task_row.status = AgentTaskStatus.CANCELLED
                task_row.completed_at = datetime.now(UTC)
                run_row = await db.get(AgentTaskRun, run_id)
                if run_row is not None:
                    run_row.status = "cancelled"
                    run_row.outcome = "cancelled"
                    run_row.finished_at = task_row.completed_at
                await db.commit()
                await record_task_log(
                    task=task_row,
                    action="task.cancelled",
                    level="warning",
                    success=False,
                    extra={"outcome": "cancelled"},
                    session_factory=session_factory,
                )
        if bus is not None:
            await bus.publish(
                TaskCompleteEvent(
                    task_id=task_id,
                    agent_id="orchestrator",
                    agent_role="orchestrator",
                    phase="reporting",
                    message="File scan cancelled",
                    payload={"status": "cancelled"},
                )
            )
        raise
    except Exception as exc:
        logger.exception("File scan task %s failed: %s", task_id, exc)
        try:
            async with session_factory() as db:
                task_row = await db.get(AgentTask, task_id)
                if task_row is not None and task_row.status not in {
                    AgentTaskStatus.COMPLETED,
                    AgentTaskStatus.CANCELLED,
                }:
                    task_row.status = AgentTaskStatus.FAILED
                    task_row.error_message = _clean(str(exc) or type(exc).__name__)
                    task_row.completed_at = datetime.now(UTC)
                    run_row = await db.get(AgentTaskRun, run_id)
                    if run_row is not None:
                        run_row.status = "failed"
                        run_row.outcome = "failed"
                        run_row.finished_at = task_row.completed_at
                    await db.commit()
                    await record_task_log(
                        task=task_row,
                        action="task.failed",
                        level="error",
                        success=False,
                        extra={"outcome": "failed", "error": task_row.error_message},
                        session_factory=session_factory,
                    )
            if bus is not None:
                await bus.publish(
                    RuntimeEvent(
                        task_id=task_id,
                        agent_id="orchestrator",
                        agent_role="orchestrator",
                        phase="reporting",
                        event_type="error",
                        message=str(exc) or type(exc).__name__,
                        payload={"status": "failed"},
                    )
                )
        except Exception:
            logger.warning("Failed to record file scan task failure for %s", task_id, exc_info=True)
    finally:
        if llm_service is not None:
            try:
                await llm_service.close()
            except Exception:
                logger.warning("Could not close file scan LLM adapter", exc_info=True)
        if realtime_publisher is not None:
            try:
                await realtime_publisher.close()
            except Exception:
                logger.warning("Could not close file scan realtime publisher", exc_info=True)
        cleanup_workspace(run_id)
        if _cancel_events.get(task_id) is cancel:
            _cancel_events.pop(task_id, None)


async def llm_service_prepare(
    db: AsyncSession,
    user_bundle: dict,
    rule_set_id: str | None,
    prompt_template_id: str | None,
    *,
    task: AgentTask | None = None,
) -> dict[str, Any]:
    service = LLMService(user_config=user_bundle)
    if task is not None:
        service.log_context = {
            "task_id": getattr(task, "id", None),
            "user_id": getattr(task, "created_by", None),
            "purpose": "file_scan",
        }
    try:
        analyzer = await service.prepare_code_analysis(db, rule_set_id, prompt_template_id)
    except Exception:
        await service.close()
        raise
    return {"_service": service, "analyzer": analyzer}
