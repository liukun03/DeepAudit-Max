"""Application-level task lifecycle rules shared by HTTP handlers and the worker."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import is_queue_execution_mode
from app.models.agent_task import (
    AgentCheckpoint,
    AgentContextArtifact,
    AgentEvent,
    AgentFinding,
    AgentTask,
    AgentTaskRun,
    AgentTaskStatus,
    AgentTreeNode,
    AnalysisMode,
    AuditBlackboardNote,
    AuditSastSignal,
    AuditSlice,
)
from app.models.task_job import TaskJobKind, TaskJobPriority
from app.services.audit_engine.persistence import _cancel_events, worker_identity
from app.services.realtime import publish_control
from app.services.task_queue import cancel_queued_jobs, enqueue_job, has_active_job

_TERMINAL_TASK_STATUSES = {
    AgentTaskStatus.COMPLETED,
    AgentTaskStatus.FAILED,
    AgentTaskStatus.CANCELLED,
}


class TaskLifecycleError(Exception):
    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def _queue_enabled() -> bool:
    return is_queue_execution_mode()


class TaskLifecycleService:
    """Queue scheduling, resume validation, cancellation and deletion in one place."""

    @staticmethod
    async def task_has_live_run(
        db: AsyncSession, task_id: str, local_running: dict[str, Any]
    ) -> bool:
        if _queue_enabled():
            return await has_active_job(db, task_id)
        task = local_running.get(task_id)
        return task is not None and not task.done()

    @staticmethod
    def enqueue_execution(
        db: AsyncSession,
        task_id: str,
        *,
        resume: bool = False,
        checkpoint_id: str | None = None,
        analysis_mode: str = AnalysisMode.AGENT_AUDIT,
    ) -> bool:
        """Enqueue a job when running in queue mode; return whether queue mode is active."""
        if not _queue_enabled():
            return False
        is_file_scan = analysis_mode == AnalysisMode.FILE_SCAN
        payload: dict[str, Any] = {}
        if resume and not is_file_scan:
            payload = {"resume": True, "checkpoint_id": checkpoint_id}
        enqueue_job(
            db,
            kind=TaskJobKind.FILE_SCAN if is_file_scan else TaskJobKind.AGENT_AUDIT,
            task_id=task_id,
            payload=payload,
            priority=TaskJobPriority.FILE_SCAN if is_file_scan else TaskJobPriority.AGENT_AUDIT,
        )
        return True

    @staticmethod
    def schedule_embedded(
        background_tasks,
        launcher: Callable[..., Awaitable[None]],
        task_id: str,
        *,
        resume: bool = False,
        checkpoint_id: str | None = None,
    ) -> None:
        if resume:
            background_tasks.add_task(launcher, task_id, resume=True, checkpoint_id=checkpoint_id)
        else:
            background_tasks.add_task(launcher, task_id)

    @staticmethod
    def require_v2(task: AgentTask, *, detail: str) -> None:
        if (task.engine_version or "v1") != "v2":
            raise TaskLifecycleError(400, detail)

    @staticmethod
    async def prepare_resume(
        db: AsyncSession,
        task: AgentTask,
        body,
    ) -> dict[str, Any]:
        """Validate resume eligibility and compute the conditional update values."""
        plan = task.audit_plan or {}
        file_scan = task.analysis_mode == AnalysisMode.FILE_SCAN
        if file_scan and body.checkpoint_id is not None:
            raise TaskLifecycleError(400, "快速扫描不支持检查点，请重新扫描")
        if task.status == AgentTaskStatus.COMPLETED:
            incomplete = await db.scalar(
                select(AuditSlice.id)
                .where(
                    AuditSlice.task_id == task.id,
                    AuditSlice.status.in_(["pending", "running", "failed"]),
                )
                .limit(1)
            )
            if not (
                incomplete
                or task.error_message
                or plan.get("resumable")
                or (task.slices_completed or 0) < (task.slices_total or 0)
            ):
                raise TaskLifecycleError(
                    400,
                    "任务已完整完成，无需重新扫描" if file_scan else "任务已完整完成，无需断点续跑",
                )
        elif task.status not in {
            AgentTaskStatus.FAILED,
            AgentTaskStatus.CANCELLED,
            AgentTaskStatus.PAUSED,
        }:
            raise TaskLifecycleError(
                400,
                (
                    f"当前状态无法重新扫描: {task.status}"
                    if file_scan
                    else f"当前状态无法断点续跑: {task.status}"
                ),
            )

        if not file_scan and body.checkpoint_id is not None:
            exists = await db.scalar(
                select(AgentCheckpoint.id).where(
                    AgentCheckpoint.task_id == task.id,
                    AgentCheckpoint.id == body.checkpoint_id,
                )
            )
            if not exists:
                raise TaskLifecycleError(404, "检查点不存在")

        spent = task.tokens_used or 0
        budget = task.token_budget
        if "token_budget" in body.model_fields_set:
            budget = body.token_budget or None
        elif body.additional_token_budget is not None:
            budget = spent + body.additional_token_budget
        elif task.token_budget and task.status == AgentTaskStatus.COMPLETED:
            # The public status also represents partial and budget-exhausted runs.
            outcome = await db.scalar(
                select(AgentTreeNode.status).where(
                    AgentTreeNode.task_id == task.id,
                    AgentTreeNode.agent_id == "orchestrator",
                )
            )
            if outcome == "budget_exhausted" or (
                outcome is None and (task.error_message or "").startswith("Token 预算已耗尽")
            ):
                budget = spent + 20_000_000

        queued_plan = (
            {
                **plan,
                **worker_identity(),
                "auto_retry_count": 0,
                "run_id": None,
                "run_started_at": datetime.now(UTC).isoformat(),
                "resume_requested": False,
                "rescan_requested": True,
            }
            if file_scan
            else {
                **plan,
                **worker_identity(),
                "auto_retry_count": 0,
                "run_id": None,
                "run_started_at": datetime.now(UTC).isoformat(),
                "resume_requested": True,
                "requested_checkpoint_id": body.checkpoint_id,
            }
        )
        values = {
            "status": AgentTaskStatus.RUNNING,
            "error_message": None,
            "completed_at": None,
            "audit_plan": queued_plan,
            "token_budget": budget,
            "timeout_seconds": (body.timeout_seconds or None)
            if "timeout_seconds" in body.model_fields_set
            else task.timeout_seconds,
        }
        return {"values": values, "budget": budget, "checkpoint_id": body.checkpoint_id}

    @staticmethod
    async def apply_resume(db: AsyncSession, task: AgentTask, prepared: dict[str, Any]) -> bool:
        result = await db.execute(
            update(AgentTask)
            .where(AgentTask.id == task.id, AgentTask.status == task.status)
            .values(**prepared["values"])
        )
        return result.rowcount == 1

    @staticmethod
    async def enqueue_resume(
        db: AsyncSession,
        task_id: str,
        checkpoint_id: str | None,
        *,
        analysis_mode: str = AnalysisMode.AGENT_AUDIT,
    ) -> bool:
        return TaskLifecycleService.enqueue_execution(
            db,
            task_id,
            resume=True,
            checkpoint_id=checkpoint_id,
            analysis_mode=analysis_mode,
        )

    @staticmethod
    async def cancel_task(
        db: AsyncSession,
        task_id: str,
        *,
        local_cancel_event,
        request_cancel: Callable[[str], bool],
    ) -> bool:
        queue_mode = _queue_enabled()
        result = await db.execute(
            update(AgentTask)
            .where(
                AgentTask.id == task_id,
                AgentTask.status.not_in(_TERMINAL_TASK_STATUSES),
            )
            .values(status=AgentTaskStatus.CANCELLED, completed_at=datetime.now(UTC))
        )
        if queue_mode:
            await cancel_queued_jobs(db, task_id)
        await db.commit()
        if queue_mode:
            await publish_control(task_id, "cancel")
        if (
            result.rowcount
            and local_cancel_event is not None
            and _cancel_events.get(task_id) is local_cancel_event
        ):
            request_cancel(task_id)
        return bool(result.rowcount)

    @staticmethod
    async def delete_task(
        db: AsyncSession,
        task: AgentTask,
        *,
        request_cancel: Callable[[str], bool],
    ) -> None:
        request_cancel(task.id)
        queue_mode = _queue_enabled()
        if queue_mode:
            await cancel_queued_jobs(db, task.id)
        # Remove referencing rows before slices/signals and avoid relying on FK cascades.
        for model in (
            AgentTaskRun,
            AgentContextArtifact,
            AgentTreeNode,
            AgentCheckpoint,
            AgentEvent,
            AgentFinding,
            AuditSastSignal,
            AuditBlackboardNote,
            AuditSlice,
        ):
            await db.execute(delete(model).where(model.task_id == task.id))
        await db.delete(task)
        await db.commit()
        if queue_mode:
            await publish_control(task.id, "cancel")
