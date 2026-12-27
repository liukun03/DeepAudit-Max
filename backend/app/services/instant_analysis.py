"""Background execution queue for instant code analyses."""

from __future__ import annotations

import asyncio
import json
import logging
from collections import deque
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import AsyncSessionLocal
from app.models.analysis import InstantAnalysis
from app.services.llm.config_profiles import resolve_llm_config
from app.services.llm.service import LLMService
from app.services.log_center import record_log
from app.services.system_settings import get_instant_analysis_max_concurrent_per_profile

logger = logging.getLogger(__name__)

ACTIVE_ANALYSIS_STATUSES = ("queued", "analyzing")
DELETABLE_ANALYSIS_STATUSES = ("completed", "cancelled", "paused")
INTERRUPTED_ANALYSIS_ERROR = "服务重启导致分析中断，请重新提交分析"
_DEFAULT_MAX_CONCURRENT = 1
_RESCAN_INTERVAL_SECONDS = 0.5


def instant_resource_key(user_id: str, llm_config_id: str | None = None) -> str:
    """Stable concurrency bucket for one user and their frozen model profile."""
    return f"instant_analysis:{user_id}:{llm_config_id or 'legacy'}"


@dataclass(slots=True)
class InstantAnalysisPayload:
    task_id: str
    user_id: str
    code: str
    language: str
    prompt_template_id: str | None
    llm_config_id: str | None
    user_config: dict[str, Any]
    profile_frozen: bool = False
    cancel_event: asyncio.Event = field(default_factory=asyncio.Event)

    @property
    def resource_key(self) -> str:
        return instant_resource_key(self.user_id, self.llm_config_id)


async def _record_instant_event(
    record: InstantAnalysis,
    action: str,
    *,
    level: str = "info",
    success: bool = True,
    extra: dict[str, Any] | None = None,
    session_factory: Any | None = None,
    db: Any | None = None,
    commit: bool = True,
) -> None:
    await record_log(
        category="task",
        action=action,
        level=level,
        success=success,
        user_id=record.user_id,
        module="scan",
        resource_type="analysis",
        resource_id=record.id,
        detail={"language": record.language, **(extra or {})},
        session_factory=session_factory,
        db=db,
        commit=commit,
    )


async def mark_analyzing(session_factory, payload: InstantAnalysisPayload) -> bool:
    async with session_factory() as db:
        record = await db.get(InstantAnalysis, payload.task_id)
        if record is None or record.status != "queued":
            return False

        if payload.cancel_event.is_set():
            record.status = "cancelled"
            record.completed_at = datetime.now(UTC)
            await _record_instant_event(
                record,
                "instant_analysis.cancelled",
                level="warning",
                success=False,
                extra={"reason": "cancelled_before_start"},
                db=db,
                commit=False,
            )
            await db.commit()
            return False

        record.status = "analyzing"
        record.started_at = datetime.now(UTC)
        record.error_message = None
        await _record_instant_event(
            record, "instant_analysis.started", db=db, commit=False
        )
        await db.commit()
        return True


async def mark_completed(session_factory, task_id: str, result: dict[str, Any]) -> None:
    now = datetime.now(UTC)
    async with session_factory() as db:
        record = await db.get(InstantAnalysis, task_id)
        if record is None or record.status != "analyzing":
            return

        started_at = record.started_at
        if started_at is not None and started_at.tzinfo is None:
            started_at = started_at.replace(tzinfo=UTC)
        duration = (now - started_at).total_seconds() if started_at else 0.0

        record.status = "completed"
        record.analysis_result = json.dumps(result, ensure_ascii=False)
        record.issues_count = len(result.get("issues", []))
        record.quality_score = float(result.get("quality_score") or 0)
        record.analysis_time = duration
        record.completed_at = now
        record.error_message = None
        await _record_instant_event(
            record,
            "instant_analysis.completed",
            extra={
                "issues_count": record.issues_count,
                "quality_score": record.quality_score,
                "duration_seconds": round(duration, 2),
            },
            db=db,
            commit=False,
        )
        await db.commit()


async def mark_failed(session_factory, task_id: str, error_message: str) -> None:
    async with session_factory() as db:
        record = await db.get(InstantAnalysis, task_id)
        if record is None or record.status not in ACTIVE_ANALYSIS_STATUSES:
            return

        record.status = "failed"
        record.error_message = error_message[:1000]
        record.completed_at = datetime.now(UTC)
        await _record_instant_event(
            record,
            "instant_analysis.failed",
            level="error",
            success=False,
            extra={"error": record.error_message},
            db=db,
            commit=False,
        )
        await db.commit()


async def mark_cancelled(session_factory, task_id: str) -> None:
    async with session_factory() as db:
        record = await db.get(InstantAnalysis, task_id)
        if record is None or record.status not in ACTIVE_ANALYSIS_STATUSES:
            return

        record.status = "cancelled"
        record.completed_at = datetime.now(UTC)
        await _record_instant_event(
            record,
            "instant_analysis.cancelled",
            level="warning",
            success=False,
            db=db,
            commit=False,
        )
        await db.commit()


async def execute_instant_payload(session_factory, payload: InstantAnalysisPayload) -> None:
    """Execute one instant analysis payload from memory or from the durable worker queue."""
    llm_service: LLMService | None = None
    try:
        if payload.profile_frozen and payload.llm_config_id is not None:
            async with session_factory() as db:
                await resolve_llm_config(
                    db, payload.user_id, payload.llm_config_id, require_enabled=True
                )
        if not await mark_analyzing(session_factory, payload):
            return

        llm_service = LLMService(user_config=payload.user_config)
        llm_service.log_context = {
            "analysis_id": payload.task_id,
            "user_id": payload.user_id,
            "purpose": "instant_analysis",
        }
        async with session_factory() as db:
            analyzer = await llm_service.prepare_code_analysis(
                db,
                rule_set_id=None,
                prompt_template_id=payload.prompt_template_id,
                use_default_template=True,
            )

        if payload.cancel_event.is_set():
            await mark_cancelled(session_factory, payload.task_id)
            return

        result = await analyzer(payload.code, payload.language)
        if payload.cancel_event.is_set():
            await mark_cancelled(session_factory, payload.task_id)
            return

        await mark_completed(session_factory, payload.task_id, result)
    except asyncio.CancelledError:
        await asyncio.shield(mark_cancelled(session_factory, payload.task_id))
    except Exception as exc:
        logger.warning("Instant analysis %s failed: %s", payload.task_id, exc)
        await mark_failed(session_factory, payload.task_id, str(exc))
    finally:
        if llm_service is not None:
            try:
                await llm_service.close()
            except Exception:
                logger.warning("Could not close instant analysis LLM adapter", exc_info=True)


class InstantAnalysisQueue:
    """Run instant analyses with per-(user, profile) concurrency read from system settings."""

    def __init__(
        self,
        session_factory=AsyncSessionLocal,
        max_concurrent: int | None = None,
    ) -> None:
        self._session_factory = session_factory
        self.max_concurrent = max_concurrent
        self._payloads: dict[str, InstantAnalysisPayload] = {}
        self._queue: deque[str] = deque()
        self._running: dict[str, asyncio.Task[None]] = {}
        self._draining = False
        self._drain_requested = False
        self._drain_task: asyncio.Task[None] | None = None
        self._rescan_handle: asyncio.TimerHandle | None = None
        self._closed = False

    def set_session_factory(self, session_factory):
        previous = self._session_factory
        self._session_factory = session_factory
        return previous

    def enqueue(self, payload: InstantAnalysisPayload) -> None:
        if self._closed:
            return
        if payload.task_id in self._running:
            return
        if payload.task_id in self._payloads and payload.task_id in self._queue:
            return
        self._payloads[payload.task_id] = payload
        if payload.task_id not in self._queue:
            self._queue.append(payload.task_id)
        self._request_drain()

    def cancel(self, task_id: str) -> bool:
        payload = self._payloads.get(task_id)
        if payload is None:
            return False

        payload.cancel_event.set()
        running = self._running.get(task_id)
        if running is not None:
            if not running.done():
                running.cancel()
            return True

        try:
            self._queue.remove(task_id)
        except ValueError:
            pass
        self._payloads.pop(task_id, None)
        if not self._queue:
            self._cancel_rescan()
        return True

    def notify_settings_changed(self) -> None:
        if not self._closed and self._queue:
            self._request_drain()

    async def _read_max_concurrent(self) -> int:
        if self.max_concurrent is not None:
            return max(1, int(self.max_concurrent))
        try:
            async with self._session_factory() as db:
                return await get_instant_analysis_max_concurrent_per_profile(db)
        except Exception as exc:
            logger.warning("Could not read instant analysis concurrency setting: %s", exc)
            return _DEFAULT_MAX_CONCURRENT

    def _request_drain(self) -> None:
        self._drain_requested = True
        if self._closed or self._draining:
            return
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return
        self._draining = True
        self._drain_task = loop.create_task(self._drain_loop(), name="instant-analysis-drain")

    async def _drain_loop(self) -> None:
        try:
            while self._drain_requested and not self._closed:
                self._drain_requested = False
                await self._drain_once()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Instant analysis queue drain failed")
        finally:
            self._draining = False
            self._drain_task = None
            if self._queue and not self._closed:
                self._schedule_rescan()
            if self._drain_requested and not self._closed:
                self._request_drain()

    async def _drain_once(self) -> None:
        if not self._queue or self._closed:
            return
        limit = await self._read_max_concurrent()
        running_by_resource: dict[str, int] = {}
        for running_id in self._running:
            payload = self._payloads.get(running_id)
            if payload is not None:
                key = payload.resource_key
                running_by_resource[key] = running_by_resource.get(key, 0) + 1

        remaining: deque[str] = deque()
        while self._queue:
            task_id = self._queue.popleft()
            payload = self._payloads.get(task_id)
            if payload is None or payload.cancel_event.is_set():
                self._payloads.pop(task_id, None)
                continue
            key = payload.resource_key
            if running_by_resource.get(key, 0) >= limit:
                remaining.append(task_id)
                continue
            self._start_payload(payload)
            running_by_resource[key] = running_by_resource.get(key, 0) + 1

        self._queue = remaining
        if self._queue and not self._closed:
            self._schedule_rescan()

    def _start_payload(self, payload: InstantAnalysisPayload) -> None:
        task = asyncio.create_task(
            self._execute(payload),
            name=f"instant-analysis:{payload.task_id}",
        )
        self._running[payload.task_id] = task
        task.add_done_callback(
            lambda finished, task_id=payload.task_id: self._on_done(task_id, finished)
        )

    def _on_done(self, task_id: str, task: asyncio.Task[None]) -> None:
        if self._running.get(task_id) is task:
            self._running.pop(task_id, None)
            self._payloads.pop(task_id, None)
        if not task.cancelled():
            try:
                task.result()
            except Exception:
                logger.exception("Instant analysis worker crashed for %s", task_id)
        if not self._queue and not self._running:
            self._cancel_rescan()
        if not self._closed:
            self._request_drain()

    def _schedule_rescan(self) -> None:
        if self._closed or self._rescan_handle is not None or not self._queue:
            return
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return
        self._rescan_handle = loop.call_later(_RESCAN_INTERVAL_SECONDS, self._on_rescan)

    def _on_rescan(self) -> None:
        self._rescan_handle = None
        if not self._closed and self._queue:
            self._request_drain()

    def _cancel_rescan(self) -> None:
        if self._rescan_handle is not None:
            self._rescan_handle.cancel()
            self._rescan_handle = None

    async def _execute(self, payload: InstantAnalysisPayload) -> None:
        await execute_instant_payload(self._session_factory, payload)

    async def _mark_analyzing(self, payload: InstantAnalysisPayload) -> bool:
        return await mark_analyzing(self._session_factory, payload)

    async def _mark_completed(self, task_id: str, result: dict[str, Any]) -> None:
        await mark_completed(self._session_factory, task_id, result)

    async def _mark_failed(self, task_id: str, error_message: str) -> None:
        await mark_failed(self._session_factory, task_id, error_message)

    async def _mark_cancelled(self, task_id: str) -> None:
        await mark_cancelled(self._session_factory, task_id)

    async def shutdown(self) -> None:
        self._closed = True
        self._drain_requested = False
        self._cancel_rescan()
        drain_task = self._drain_task
        if drain_task is not None and not drain_task.done():
            drain_task.cancel()
        payloads = list(self._payloads.values())
        for payload in payloads:
            payload.cancel_event.set()
        running = list(self._running.values())
        for task in running:
            if not task.done():
                task.cancel()
        wait_for = [task for task in [drain_task, *running] if task is not None]
        if wait_for:
            await asyncio.gather(*wait_for, return_exceptions=True)
        self._drain_task = None
        self._draining = False
        self._running.clear()
        self._payloads.clear()
        self._queue.clear()
        self._closed = False


async def recover_interrupted_instant_analyses(db: AsyncSession) -> None:
    """Active tasks only hold code in memory, so a restart cannot safely resume them."""

    await db.execute(
        update(InstantAnalysis)
        .where(InstantAnalysis.status.in_(ACTIVE_ANALYSIS_STATUSES))
        .values(
            status="failed",
            error_message=INTERRUPTED_ANALYSIS_ERROR,
            completed_at=datetime.now(UTC),
        )
    )
    await db.commit()


instant_analysis_queue = InstantAnalysisQueue()
