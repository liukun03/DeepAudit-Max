"""Batched durable event journal for one running audit task."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable

from .runtime import RuntimeEvent

logger = logging.getLogger(__name__)


class _FlushMarker:
    def __init__(self) -> None:
        self.done = asyncio.Event()


_STOP = object()


class TaskEventJournal:
    """Buffer runtime events and persist them in batches without blocking publish."""

    def __init__(
        self,
        flush_callback: Callable[[list[RuntimeEvent]], Awaitable[None]],
        *,
        batch_size: int = 50,
        flush_interval: float = 0.05,
        on_inactive: Callable[[], None] | None = None,
    ) -> None:
        self._flush_callback = flush_callback
        self._batch_size = batch_size
        self._flush_interval = flush_interval
        self._on_inactive = on_inactive
        self._queue: asyncio.Queue = asyncio.Queue()
        self.failed = False
        self._runner = asyncio.create_task(self._run(), name="task-event-journal")

    async def add(self, event: RuntimeEvent) -> None:
        await self._queue.put(event)

    async def flush(self) -> None:
        if self.failed:
            return
        marker = _FlushMarker()
        await self._queue.put(marker)
        await marker.done.wait()

    async def _flush_batch(self, events: list[RuntimeEvent]) -> None:
        if not events or self.failed:
            return
        try:
            await self._flush_callback(events)
        except asyncio.CancelledError:
            # _InactiveRun is a CancelledError subclass from the persistence fence.
            self.failed = True
            if self._on_inactive is not None:
                self._on_inactive()
        except Exception:
            logger.exception("Failed to persist runtime event batch")
            self.failed = True

    async def _run(self) -> None:
        loop = asyncio.get_running_loop()
        while True:
            first = await self._queue.get()
            if first is _STOP:
                return
            if isinstance(first, _FlushMarker):
                first.done.set()
                continue
            events: list[RuntimeEvent] = [first]
            marker: _FlushMarker | None = None
            stop = False
            deadline = loop.time() + self._flush_interval
            while len(events) < self._batch_size:
                try:
                    item = self._queue.get_nowait()
                except asyncio.QueueEmpty:
                    remaining = deadline - loop.time()
                    if remaining <= 0:
                        break
                    try:
                        item = await asyncio.wait_for(self._queue.get(), timeout=remaining)
                    except TimeoutError:
                        break
                if item is _STOP:
                    stop = True
                    break
                if isinstance(item, _FlushMarker):
                    marker = item
                    break
                events.append(item)
            await self._flush_batch(events)
            if marker is not None:
                marker.done.set()
            if stop:
                return

    async def close(self) -> None:
        await self._queue.put(_STOP)
        try:
            await asyncio.wait_for(self._runner, timeout=30.0)
        except Exception:
            self._runner.cancel()
            await asyncio.gather(self._runner, return_exceptions=True)
