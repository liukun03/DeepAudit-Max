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
from app.services.llm.service import LLMService

logger = logging.getLogger(__name__)

INSTANT_ANALYSIS_MAX_CONCURRENT = 2
ACTIVE_ANALYSIS_STATUSES = ("queued", "analyzing")
DELETABLE_ANALYSIS_STATUSES = ("completed", "failed", "cancelled", "paused")
INTERRUPTED_ANALYSIS_ERROR = "服务重启导致分析中断，请重新提交分析"


@dataclass(slots=True)
class InstantAnalysisPayload:
    task_id: str
    user_id: str
    code: str
    language: str
    prompt_template_id: str | None
    llm_config_id: str | None
    user_config: dict[str, Any]
    cancel_event: asyncio.Event = field(default_factory=asyncio.Event)


async def mark_analyzing(session_factory, payload: InstantAnalysisPayload) -> bool:
    async with session_factory() as db:
        record = await db.get(InstantAnalysis, payload.task_id)
        if record is None or record.status != "queued":
            return False

        if payload.cancel_event.is_set():
            record.status = "cancelled"
            record.completed_at = datetime.now(UTC)
            await db.commit()
            return False

        record.status = "analyzing"
        record.started_at = datetime.now(UTC)
        record.error_message = None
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
        await db.commit()


async def mark_failed(session_factory, task_id: str, error_message: str) -> None:
    async with session_factory() as db:
        record = await db.get(InstantAnalysis, task_id)
        if record is None or record.status not in ACTIVE_ANALYSIS_STATUSES:
            return

        record.status = "failed"
        record.error_message = error_message[:1000]
        record.completed_at = datetime.now(UTC)
        await db.commit()


async def mark_cancelled(session_factory, task_id: str) -> None:
    async with session_factory() as db:
        record = await db.get(InstantAnalysis, task_id)
        if record is None or record.status not in ACTIVE_ANALYSIS_STATUSES:
            return

        record.status = "cancelled"
        record.completed_at = datetime.now(UTC)
        await db.commit()


async def execute_instant_payload(session_factory, payload: InstantAnalysisPayload) -> None:
    """Execute one instant analysis payload from memory or from the durable worker queue."""
    llm_service: LLMService | None = None
    try:
        if not await mark_analyzing(session_factory, payload):
            return

        llm_service = LLMService(user_config=payload.user_config)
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
    """Run at most two analyses per backend process while preserving FIFO order."""

    def __init__(
        self,
        session_factory=AsyncSessionLocal,
        max_concurrent: int = INSTANT_ANALYSIS_MAX_CONCURRENT,
    ) -> None:
        self._session_factory = session_factory
        self.max_concurrent = max_concurrent
        self._payloads: dict[str, InstantAnalysisPayload] = {}
        self._queue: deque[str] = deque()
        self._running: dict[str, asyncio.Task[None]] = {}

    def set_session_factory(self, session_factory):
        previous = self._session_factory
        self._session_factory = session_factory
        return previous

    def enqueue(self, payload: InstantAnalysisPayload) -> None:
        self._payloads[payload.task_id] = payload
        self._queue.append(payload.task_id)
        self._drain()

    def cancel(self, task_id: str) -> bool:
        payload = self._payloads.get(task_id)
        if payload is None:
            return False

        payload.cancel_event.set()
        try:
            self._queue.remove(task_id)
        except ValueError:
            pass

        running = self._running.get(task_id)
        if running is not None and not running.done():
            running.cancel()
        return True

    def _drain(self) -> None:
        while len(self._running) < self.max_concurrent:
            next_payload = None
            while self._queue:
                task_id = self._queue.popleft()
                payload = self._payloads.get(task_id)
                if payload is None or payload.cancel_event.is_set():
                    self._payloads.pop(task_id, None)
                    continue
                next_payload = payload
                break

            if next_payload is None:
                break

            task = asyncio.create_task(
                self._execute(next_payload),
                name=f"instant-analysis:{next_payload.task_id}",
            )
            self._running[next_payload.task_id] = task
            task.add_done_callback(
                lambda finished, task_id=next_payload.task_id: self._on_done(task_id, finished)
            )

    def _on_done(self, task_id: str, task: asyncio.Task[None]) -> None:
        self._running.pop(task_id, None)
        self._payloads.pop(task_id, None)
        if not task.cancelled():
            try:
                task.result()
            except Exception:
                logger.exception("Instant analysis worker crashed for %s", task_id)
        self._drain()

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
        payloads = list(self._payloads.values())
        for payload in payloads:
            payload.cancel_event.set()
        running = list(self._running.values())
        for task in running:
            if not task.done():
                task.cancel()
        if running:
            await asyncio.gather(*running, return_exceptions=True)
        self._running.clear()
        self._payloads.clear()
        self._queue.clear()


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
