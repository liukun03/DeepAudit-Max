"""Optional retention cleanup for durable task events and checkpoints."""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select

import app.core.config as core_config
from app.models.agent_task import (
    AgentCheckpoint,
    AgentEvent,
    AgentTask,
    AgentTaskStatus,
)

logger = logging.getLogger(__name__)

_TERMINAL_TASK_STATUSES = (
    AgentTaskStatus.COMPLETED,
    AgentTaskStatus.FAILED,
    AgentTaskStatus.CANCELLED,
)


async def purge_expired_task_data(
    session_factory, *, now: datetime | None = None
) -> dict[str, int]:
    """Delete old events/checkpoints belonging only to terminal tasks.

    Disabled unless TASK_EVENT_RETENTION_DAYS / TASK_CHECKPOINT_RETENTION_DAYS are set.
    Active tasks keep their history regardless of age.
    """
    settings = core_config.settings
    event_days = settings.TASK_EVENT_RETENTION_DAYS
    checkpoint_days = settings.TASK_CHECKPOINT_RETENTION_DAYS
    if event_days <= 0 and checkpoint_days <= 0:
        return {"events": 0, "checkpoints": 0}
    now = now or datetime.now(UTC)
    deleted = {"events": 0, "checkpoints": 0}
    async with session_factory() as db:
        terminal_task_ids = select(AgentTask.id).where(
            AgentTask.status.in_(_TERMINAL_TASK_STATUSES)
        )
        if event_days > 0:
            event_cutoff = now - timedelta(days=event_days)
            result = await db.execute(
                delete(AgentEvent).where(
                    AgentEvent.created_at < event_cutoff,
                    AgentEvent.task_id.in_(terminal_task_ids),
                )
            )
            deleted["events"] = int(result.rowcount or 0)
        if checkpoint_days > 0:
            checkpoint_cutoff = now - timedelta(days=checkpoint_days)
            result = await db.execute(
                delete(AgentCheckpoint).where(
                    AgentCheckpoint.created_at < checkpoint_cutoff,
                    AgentCheckpoint.task_id.in_(terminal_task_ids),
                )
            )
            deleted["checkpoints"] = int(result.rowcount or 0)
        await db.commit()
    if deleted["events"] or deleted["checkpoints"]:
        logger.info(
            "Retention removed %d event(s) and %d checkpoint(s)",
            deleted["events"],
            deleted["checkpoints"],
        )
    return deleted


async def retention_loop(session_factory, stop_event: asyncio.Event) -> None:
    settings = core_config.settings
    if settings.TASK_RETENTION_INTERVAL_SECONDS <= 0 or (
        settings.TASK_EVENT_RETENTION_DAYS <= 0 and settings.TASK_CHECKPOINT_RETENTION_DAYS <= 0
    ):
        return
    while not stop_event.is_set():
        try:
            await asyncio.wait_for(
                stop_event.wait(), timeout=settings.TASK_RETENTION_INTERVAL_SECONDS
            )
            return
        except TimeoutError:
            pass
        try:
            await purge_expired_task_data(session_factory)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("Task history retention failed: %s", exc)
