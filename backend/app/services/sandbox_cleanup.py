"""Cleanup of orphaned sandbox containers across API/Worker restarts."""

from __future__ import annotations

import asyncio
import logging

from sqlalchemy import select

from app.models.agent_task import AgentTask, AgentTaskStatus
from app.models.audit import AuditTask

logger = logging.getLogger(__name__)

_ACTIVE_AGENT_STATUSES = (
    AgentTaskStatus.RUNNING,
    AgentTaskStatus.INITIALIZING,
    AgentTaskStatus.PLANNING,
    AgentTaskStatus.INDEXING,
    AgentTaskStatus.ANALYZING,
    AgentTaskStatus.VERIFYING,
    AgentTaskStatus.REPORTING,
)


async def active_sandbox_task_ids(db) -> set[str]:
    agent_ids = await db.scalars(
        select(AgentTask.id).where(AgentTask.status.in_(_ACTIVE_AGENT_STATUSES))
    )
    legacy_ids = await db.scalars(select(AuditTask.id).where(AuditTask.status == "running"))
    return {*(agent_ids.all()), *(legacy_ids.all())}


async def cleanup_orphaned_sandboxes(session_factory, *, max_age_seconds: float | None = None):
    """Remove expired managed sandbox containers while protecting active DB tasks."""
    import app.core.config as core_config
    from app.services.audit_engine.sandbox import cleanup_orphaned_containers

    max_age = (
        max_age_seconds
        if max_age_seconds is not None
        else float(core_config.settings.SANDBOX_ORPHAN_MAX_AGE_SECONDS)
    )
    async with session_factory() as db:
        active_ids = await active_sandbox_task_ids(db)
    return await cleanup_orphaned_containers(max_age_seconds=max_age, active_task_ids=active_ids)


async def cleanup_loop(session_factory, stop_event: asyncio.Event) -> None:
    import app.core.config as core_config

    interval = core_config.settings.SANDBOX_ORPHAN_CLEANUP_INTERVAL_SECONDS
    if interval <= 0:
        return
    while not stop_event.is_set():
        try:
            removed = await cleanup_orphaned_sandboxes(session_factory)
            if removed:
                logger.info("Removed %d orphaned sandbox container(s)", removed)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("Sandbox orphan cleanup failed: %s", exc)
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=interval)
        except TimeoutError:
            continue
