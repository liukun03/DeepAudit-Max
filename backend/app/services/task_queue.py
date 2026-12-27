"""Durable task queue backed by PostgreSQL ``SKIP LOCKED`` / conditional updates.

The database is the source of truth for pending work and worker leases. Redis is only
used for live events and cancellation broadcasts; losing it never loses a task.
"""

from __future__ import annotations

import logging
from collections.abc import Iterable
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.agent_task import AgentTask, AgentTaskRun, AgentTaskStatus
from app.models.analysis import InstantAnalysis
from app.models.task_job import TaskJob, TaskJobKind, TaskJobStatus
from app.services.system_settings import get_instant_analysis_max_concurrent_per_profile

logger = logging.getLogger(__name__)

_INTERRUPTED_AGENT_ERROR = "服务重启导致任务中断，可点击断点续跑从最近检查点恢复"
_INTERRUPTED_FILE_SCAN_ERROR = "服务重启导致扫描中断，请重新扫描任务"
_INTERRUPTED_INSTANT_ERROR = "服务重启导致分析中断，请重新提交分析"
_ACTIVE_INSTANT_STATUSES = ("queued", "analyzing")


def new_worker_id() -> str:
    import os
    import socket

    return f"{socket.gethostname()}:{os.getpid()}:{uuid4().hex[:8]}"


def enqueue_job(
    db: AsyncSession,
    *,
    kind: str,
    task_id: str,
    payload: dict | None = None,
    priority: int = 0,
    available_at: datetime | None = None,
    resource_key: str | None = None,
) -> TaskJob:
    """Add a job in the caller's transaction so task state and queue agree on commit."""
    job = TaskJob(
        kind=kind,
        task_id=task_id,
        payload=payload or {},
        priority=priority,
        status=TaskJobStatus.QUEUED,
        available_at=available_at or datetime.now(UTC),
        resource_key=resource_key,
    )
    db.add(job)
    return job


async def has_active_job(db: AsyncSession, task_id: str, kind: str | None = None) -> bool:
    stmt = select(TaskJob.id).where(
        TaskJob.task_id == task_id, TaskJob.status.in_(TaskJobStatus.ACTIVE)
    )
    if kind:
        stmt = stmt.where(TaskJob.kind == kind)
    return (await db.scalar(stmt.limit(1))) is not None


async def cancel_queued_jobs(db: AsyncSession, task_id: str) -> int:
    """Cancel jobs that have not been claimed yet; running jobs get a control broadcast."""
    result = await db.execute(
        update(TaskJob)
        .where(TaskJob.task_id == task_id, TaskJob.status == TaskJobStatus.QUEUED)
        .values(
            status=TaskJobStatus.CANCELLED,
            finished_at=datetime.now(UTC),
            last_error="cancelled before execution",
            resource_slot=None,
        )
    )
    return int(result.rowcount or 0)


async def _next_free_resource_slot(db: AsyncSession, resource_key: str, limit: int) -> int | None:
    rows = (
        await db.scalars(
            select(TaskJob.resource_slot).where(
                TaskJob.status == TaskJobStatus.RUNNING,
                TaskJob.resource_key == resource_key,
            )
        )
    ).all()
    running_count = len(rows)
    if running_count >= limit:
        return None
    occupied = {int(slot) for slot in rows if slot is not None}
    for slot in range(1, limit + 1):
        if slot not in occupied:
            return slot
    return None


async def claim_next_job(
    session_factory,
    worker_id: str,
    *,
    lease_seconds: int | None = None,
    now: datetime | None = None,
    kinds: Iterable[str] | None = None,
) -> TaskJob | None:
    """Atomically claim the next runnable job. Safe for SQLite tests and PostgreSQL."""
    import app.core.config as core_config

    lease_seconds = lease_seconds or core_config.settings.WORKER_LEASE_SECONDS
    now = now or datetime.now(UTC)
    allowed_kinds = tuple(kinds) if kinds is not None else None
    if allowed_kinds is not None and not allowed_kinds:
        return None
    async with session_factory() as db:
        dialect = db.get_bind().dialect.name
        for _ in range(10):
            conditions = [TaskJob.status == TaskJobStatus.QUEUED, TaskJob.available_at <= now]
            if allowed_kinds is not None:
                conditions.append(TaskJob.kind.in_(allowed_kinds))
            stmt = (
                select(TaskJob)
                .where(*conditions)
                .order_by(TaskJob.priority.desc(), TaskJob.created_at, TaskJob.id)
                .limit(100)
            )
            if dialect == "postgresql":
                stmt = stmt.with_for_update(skip_locked=True)
            candidates = (await db.scalars(stmt)).all()
            if not candidates:
                await db.rollback()
                return None
            limit: int | None = None
            for candidate in candidates:
                values = {
                    "status": TaskJobStatus.RUNNING,
                    "lease_owner": worker_id,
                    "lease_expires_at": now + timedelta(seconds=lease_seconds),
                    "attempts": (candidate.attempts or 0) + 1,
                    "updated_at": now,
                }
                if candidate.resource_key:
                    if limit is None:
                        limit = await get_instant_analysis_max_concurrent_per_profile(db)
                    slot = await _next_free_resource_slot(db, candidate.resource_key, limit)
                    if slot is None:
                        continue
                    values["resource_slot"] = slot
                try:
                    claimed = await db.execute(
                        update(TaskJob)
                        .where(
                            TaskJob.id == candidate.id,
                            TaskJob.status == TaskJobStatus.QUEUED,
                        )
                        .values(**values)
                    )
                    if claimed.rowcount == 1:
                        await db.commit()
                        await db.refresh(candidate)
                        return candidate
                except IntegrityError:
                    # Another worker grabbed the same resource slot before our commit.
                    await db.rollback()
                    break
            else:
                await db.rollback()
                return None
            # Retry after a slot collision or an unexpected concurrent state change.
            if not candidates:
                return None
        await db.rollback()
        return None


async def renew_lease(
    session_factory,
    job_id: str,
    worker_id: str,
    *,
    lease_seconds: int | None = None,
) -> bool:
    import app.core.config as core_config

    lease_seconds = lease_seconds or core_config.settings.WORKER_LEASE_SECONDS
    now = datetime.now(UTC)
    async with session_factory() as db:
        result = await db.execute(
            update(TaskJob)
            .where(
                TaskJob.id == job_id,
                TaskJob.status == TaskJobStatus.RUNNING,
                TaskJob.lease_owner == worker_id,
            )
            .values(lease_expires_at=now + timedelta(seconds=lease_seconds), updated_at=now)
        )
        await db.commit()
        return (result.rowcount or 0) == 1


async def finish_job(
    session_factory,
    job_id: str,
    worker_id: str,
    *,
    status: str,
    error: str | None = None,
) -> bool:
    now = datetime.now(UTC)
    async with session_factory() as db:
        result = await db.execute(
            update(TaskJob)
            .where(
                TaskJob.id == job_id,
                TaskJob.status == TaskJobStatus.RUNNING,
                TaskJob.lease_owner == worker_id,
            )
            .values(
                status=status,
                last_error=(error or "")[:2000] or None,
                finished_at=now,
                updated_at=now,
                resource_slot=None,
            )
        )
        await db.commit()
        return (result.rowcount or 0) == 1


async def _mark_task_failed_in_session(
    db: AsyncSession, job: TaskJob, reason: str | None, now: datetime
) -> None:
    if job.kind in (TaskJobKind.AGENT_AUDIT, TaskJobKind.FILE_SCAN):
        task = await db.get(AgentTask, job.task_id)
        if task is not None and task.status not in (
            AgentTaskStatus.COMPLETED,
            AgentTaskStatus.FAILED,
            AgentTaskStatus.CANCELLED,
        ):
            task.status = AgentTaskStatus.FAILED
            default_error = (
                _INTERRUPTED_FILE_SCAN_ERROR
                if job.kind == TaskJobKind.FILE_SCAN
                else _INTERRUPTED_AGENT_ERROR
            )
            task.error_message = reason or default_error
            task.completed_at = now
    elif job.kind == TaskJobKind.INSTANT_ANALYSIS:
        record = await db.get(InstantAnalysis, job.task_id)
        if record is not None and record.status in _ACTIVE_INSTANT_STATUSES:
            record.status = "failed"
            record.error_message = (reason or _INTERRUPTED_INSTANT_ERROR)[:1000]
            record.completed_at = now


async def mark_job_task_failed(session_factory, job: TaskJob, reason: str | None = None) -> None:
    """Keep the task record aligned with a failed/cancelled worker job."""
    now = datetime.now(UTC)
    async with session_factory() as db:
        await _mark_task_failed_in_session(db, job, reason, now)
        await db.commit()


def _requeue_job(job: TaskJob, now: datetime, backoff_seconds: float, reason: str) -> None:
    job.status = TaskJobStatus.QUEUED
    job.lease_owner = None
    job.lease_expires_at = None
    job.available_at = now + timedelta(seconds=backoff_seconds)
    job.last_error = reason
    job.finished_at = None
    job.updated_at = now
    job.resource_slot = None


async def _finish_task_run(
    db: AsyncSession, task: AgentTask, *, status: str, outcome: str, now: datetime
) -> None:
    run_id = (task.audit_plan or {}).get("run_id")
    if not run_id:
        return
    run = await db.get(AgentTaskRun, run_id)
    if run is not None:
        run.status = status
        run.outcome = outcome
        run.finished_at = now
        run.active_duration_ms = max(
            int(run.active_duration_ms or 0),
            int((task.audit_plan or {}).get("active_duration_ms") or 0),
        )


def _finish_expired_job(job: TaskJob, status: str, error: str | None, now: datetime) -> None:
    job.status = status
    job.last_error = error
    job.finished_at = now
    job.updated_at = now
    job.resource_slot = None


async def _recover_expired_agent(
    db: AsyncSession,
    job: TaskJob,
    *,
    now: datetime,
    max_attempts: int,
    backoff: float,
    auto_retry: bool,
) -> str:
    task = await db.get(AgentTask, job.task_id)
    if task is None:
        _finish_expired_job(job, TaskJobStatus.FAILED, _INTERRUPTED_AGENT_ERROR, now)
        return TaskJobStatus.FAILED
    if task.status == AgentTaskStatus.COMPLETED:
        await _finish_task_run(db, task, status="completed", outcome="completed", now=now)
        _finish_expired_job(job, TaskJobStatus.SUCCEEDED, None, now)
        return TaskJobStatus.SUCCEEDED
    if task.status == AgentTaskStatus.CANCELLED:
        await _finish_task_run(db, task, status="cancelled", outcome="cancelled", now=now)
        _finish_expired_job(job, TaskJobStatus.CANCELLED, "task cancelled", now)
        return TaskJobStatus.CANCELLED
    if task.status == AgentTaskStatus.FAILED:
        await _finish_task_run(db, task, status="failed", outcome="failed", now=now)
        _finish_expired_job(job, TaskJobStatus.FAILED, task.error_message, now)
        return TaskJobStatus.FAILED
    if auto_retry and (job.attempts or 0) < max_attempts:
        plan = dict(task.audit_plan or {})
        plan.update({"resume_requested": True, "requested_checkpoint_id": None})
        task.audit_plan = plan
        task.status = AgentTaskStatus.RUNNING
        task.error_message = None
        task.completed_at = None
        payload = dict(job.payload or {})
        payload.update({"resume": True, "checkpoint_id": None})
        await _finish_task_run(db, task, status="failed", outcome="failed", now=now)
        job.payload = payload
        _requeue_job(job, now, backoff, "worker lease expired; retry scheduled")
        return TaskJobStatus.QUEUED
    await _finish_task_run(db, task, status="failed", outcome="failed", now=now)
    _finish_expired_job(job, TaskJobStatus.FAILED, _INTERRUPTED_AGENT_ERROR, now)
    await _mark_task_failed_in_session(db, job, None, now)
    return TaskJobStatus.FAILED


async def _recover_expired_instant(
    db: AsyncSession, job: TaskJob, *, now: datetime, max_attempts: int, backoff: float
) -> str:
    record = await db.get(InstantAnalysis, job.task_id)
    if record is None:
        _finish_expired_job(job, TaskJobStatus.FAILED, _INTERRUPTED_INSTANT_ERROR, now)
        return TaskJobStatus.FAILED
    if record.status == "completed":
        _finish_expired_job(job, TaskJobStatus.SUCCEEDED, None, now)
        return TaskJobStatus.SUCCEEDED
    if record.status == "cancelled":
        _finish_expired_job(job, TaskJobStatus.CANCELLED, "analysis cancelled", now)
        return TaskJobStatus.CANCELLED
    if record.status == "failed":
        _finish_expired_job(job, TaskJobStatus.FAILED, record.error_message, now)
        return TaskJobStatus.FAILED
    if (job.attempts or 0) < max_attempts:
        record.status = "queued"
        record.started_at = None
        record.error_message = None
        record.completed_at = None
        _requeue_job(job, now, backoff, "worker lease expired; retry scheduled")
        return TaskJobStatus.QUEUED
    _finish_expired_job(job, TaskJobStatus.FAILED, _INTERRUPTED_INSTANT_ERROR, now)
    await _mark_task_failed_in_session(db, job, None, now)
    return TaskJobStatus.FAILED


async def _recover_expired_file_scan(
    db: AsyncSession, job: TaskJob, *, now: datetime, max_attempts: int, backoff: float
) -> str:
    task = await db.get(AgentTask, job.task_id)
    if task is None:
        _finish_expired_job(job, TaskJobStatus.FAILED, _INTERRUPTED_FILE_SCAN_ERROR, now)
        return TaskJobStatus.FAILED
    if task.status == AgentTaskStatus.COMPLETED:
        await _finish_task_run(db, task, status="completed", outcome="completed", now=now)
        _finish_expired_job(job, TaskJobStatus.SUCCEEDED, None, now)
        return TaskJobStatus.SUCCEEDED
    if task.status == AgentTaskStatus.CANCELLED:
        await _finish_task_run(db, task, status="cancelled", outcome="cancelled", now=now)
        _finish_expired_job(job, TaskJobStatus.CANCELLED, "task cancelled", now)
        return TaskJobStatus.CANCELLED
    if task.status == AgentTaskStatus.FAILED:
        await _finish_task_run(db, task, status="failed", outcome="failed", now=now)
        _finish_expired_job(job, TaskJobStatus.FAILED, task.error_message, now)
        return TaskJobStatus.FAILED
    if (job.attempts or 0) < max_attempts:
        task.status = AgentTaskStatus.RUNNING
        task.error_message = None
        task.completed_at = None
        await _finish_task_run(db, task, status="failed", outcome="failed", now=now)
        job.payload = {}
        _requeue_job(job, now, backoff, "worker lease expired; retry scheduled")
        return TaskJobStatus.QUEUED
    await _finish_task_run(db, task, status="failed", outcome="failed", now=now)
    _finish_expired_job(job, TaskJobStatus.FAILED, _INTERRUPTED_FILE_SCAN_ERROR, now)
    await _mark_task_failed_in_session(db, job, None, now)
    return TaskJobStatus.FAILED


async def recover_expired_jobs(session_factory, *, now: datetime | None = None) -> int:
    """Recover jobs whose worker crashed.

    Instant analyses are idempotent and are re-queued within the attempt budget; Agent
    audits are re-queued with resume semantics when enabled; file scans retry within
    the worker attempt budget and fail when that budget is exhausted.
    Jobs whose task already reached a terminal state are marked accordingly.
    """
    import app.core.config as core_config

    settings = core_config.settings
    max_attempts = settings.WORKER_MAX_ATTEMPTS
    backoff = settings.WORKER_RETRY_BACKOFF_SECONDS
    auto_retry_agent = settings.WORKER_AUTO_RETRY_AGENT
    now = now or datetime.now(UTC)
    processed: list[str] = []
    retried = 0
    async with session_factory() as db:
        dialect = db.get_bind().dialect.name
        stmt = select(TaskJob).where(
            TaskJob.status == TaskJobStatus.RUNNING,
            TaskJob.lease_expires_at.is_not(None),
            TaskJob.lease_expires_at < now,
        )
        if dialect == "postgresql":
            stmt = stmt.with_for_update(skip_locked=True)
        jobs = (await db.scalars(stmt)).all()
        for job in jobs:
            processed.append(job.id)
            if job.kind == TaskJobKind.AGENT_AUDIT:
                outcome = await _recover_expired_agent(
                    db,
                    job,
                    now=now,
                    max_attempts=max_attempts,
                    backoff=backoff,
                    auto_retry=auto_retry_agent,
                )
            elif job.kind == TaskJobKind.FILE_SCAN:
                outcome = await _recover_expired_file_scan(
                    db, job, now=now, max_attempts=max_attempts, backoff=backoff
                )
            elif job.kind == TaskJobKind.INSTANT_ANALYSIS:
                outcome = await _recover_expired_instant(
                    db, job, now=now, max_attempts=max_attempts, backoff=backoff
                )
            else:
                _finish_expired_job(job, TaskJobStatus.FAILED, "unknown job kind", now)
                outcome = TaskJobStatus.FAILED
            if outcome == TaskJobStatus.QUEUED:
                retried += 1
        await db.commit()
    if processed:
        logger.warning(
            "Recovered %d expired task job(s); %d re-queued for retry",
            len(processed),
            retried,
        )
    return len(processed)


async def collect_queue_overview(db: AsyncSession, *, now: datetime | None = None) -> dict:
    """Queue depth and active lease data for the admin runtime overview."""
    now = now or datetime.now(UTC)
    counts = dict.fromkeys(
        (
            TaskJobStatus.QUEUED,
            TaskJobStatus.RUNNING,
            TaskJobStatus.SUCCEEDED,
            TaskJobStatus.FAILED,
            TaskJobStatus.CANCELLED,
        ),
        0,
    )
    for status, count in (
        await db.execute(select(TaskJob.status, func.count()).group_by(TaskJob.status))
    ).all():
        counts[str(status)] = int(count)

    by_kind: dict[str, dict[str, int]] = {}
    for kind, status, count in (
        await db.execute(
            select(TaskJob.kind, TaskJob.status, func.count()).group_by(
                TaskJob.kind, TaskJob.status
            )
        )
    ).all():
        bucket = by_kind.setdefault(
            str(kind),
            {
                TaskJobStatus.QUEUED: 0,
                TaskJobStatus.RUNNING: 0,
                TaskJobStatus.SUCCEEDED: 0,
                TaskJobStatus.FAILED: 0,
                TaskJobStatus.CANCELLED: 0,
            },
        )
        bucket[str(status)] = int(count)

    oldest_queued_at = await db.scalar(
        select(func.min(TaskJob.created_at)).where(TaskJob.status == TaskJobStatus.QUEUED)
    )
    if oldest_queued_at is not None and oldest_queued_at.tzinfo is None:
        oldest_queued_at = oldest_queued_at.replace(tzinfo=UTC)
    oldest_age = (
        max(0.0, round((now - oldest_queued_at).total_seconds(), 2))
        if oldest_queued_at is not None
        else None
    )

    lease_rows = (
        await db.execute(
            select(TaskJob.lease_owner, func.count())
            .where(
                TaskJob.status == TaskJobStatus.RUNNING,
                TaskJob.lease_owner.is_not(None),
            )
            .group_by(TaskJob.lease_owner)
            .order_by(TaskJob.lease_owner)
        )
    ).all()
    lease_owners = [
        {"worker_id": str(owner), "running_jobs": int(count)} for owner, count in lease_rows
    ]

    running_jobs = []
    for job in (
        await db.scalars(
            select(TaskJob)
            .where(TaskJob.status == TaskJobStatus.RUNNING)
            .order_by(TaskJob.available_at, TaskJob.created_at)
            .limit(100)
        )
    ).all():
        running_jobs.append(
            {
                "id": job.id,
                "kind": job.kind,
                "task_id": job.task_id,
                "lease_owner": job.lease_owner,
                "lease_expires_at": job.lease_expires_at,
                "attempts": int(job.attempts or 0),
                "priority": int(job.priority or 0),
            }
        )

    return {
        "checked_at": now,
        "counts": counts,
        "by_kind": by_kind,
        "oldest_queued_at": oldest_queued_at,
        "oldest_queued_age_seconds": oldest_age,
        "lease_owners": lease_owners,
        "running_jobs": running_jobs,
        "running_jobs_total": int(counts.get(TaskJobStatus.RUNNING, 0)),
    }


async def cancel_or_delete_jobs_for_task(db: AsyncSession, task_id: str) -> int:
    return await cancel_queued_jobs(db, task_id)
