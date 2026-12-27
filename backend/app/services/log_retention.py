"""Retention cleanup for unified log center entries."""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete

from app.models.log_entry import LogEntry
from app.services.system_settings import get_log_retention_days

logger = logging.getLogger(__name__)


async def purge_expired_logs(
    session_factory, *, retention_days: int | None = None, now: datetime | None = None
) -> int:
    """Delete log center entries older than the configured retention window.

    ``retention_days`` of 0 disables automatic cleanup.
    """
    if retention_days is None:
        async with session_factory() as db:
            retention_days = await get_log_retention_days(db)
    if retention_days <= 0:
        return 0
    cutoff = (now or datetime.now(UTC)) - timedelta(days=retention_days)
    async with session_factory() as db:
        result = await db.execute(delete(LogEntry).where(LogEntry.created_at < cutoff))
        await db.commit()
        removed = int(result.rowcount or 0)
    if removed:
        logger.info(
            "Log retention removed %d log entry(s) older than %d day(s)", removed, retention_days
        )
    return removed


async def log_retention_loop(session_factory, stop_event: asyncio.Event) -> None:
    interval = 3600.0
    while not stop_event.is_set():
        try:
            await purge_expired_logs(session_factory)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("Log retention cleanup failed: %s", exc)
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=interval)
            return
        except TimeoutError:
            continue
