"""Live event fan-out and cancellation broadcasts for API/Worker containers.

PostgreSQL ``agent_events`` remains the durable history. Redis Pub/Sub only carries
real-time frames and control messages between processes. Embedded deployments and tests
use a process-local implementation with the same interface.
"""

from __future__ import annotations

import asyncio
import json
import logging
from contextlib import asynccontextmanager

import app.core.config as core_config

logger = logging.getLogger(__name__)

_EVENT_CHANNEL_PREFIX = "deepaudit:events:"
_CONTROL_CHANNEL = "deepaudit:control"


def _offer(queue: asyncio.Queue, item) -> None:
    if queue.full():
        try:
            queue.get_nowait()
            queue.task_done()
        except (asyncio.QueueEmpty, ValueError):
            pass
    try:
        queue.put_nowait(item)
    except asyncio.QueueFull:
        pass


class MemoryBroker:
    """Single-process broker used by embedded development and unit tests."""

    def __init__(self) -> None:
        self._event_subscribers: dict[str, set[asyncio.Queue]] = {}
        self._control_subscribers: set[asyncio.Queue] = set()

    async def publish_event(self, task_id: str, frame: dict) -> None:
        for queue in tuple(self._event_subscribers.get(task_id, ())):
            _offer(queue, frame)

    async def publish_control(self, task_id: str, action: str) -> None:
        message = {"task_id": task_id, "action": action}
        for queue in tuple(self._control_subscribers):
            _offer(queue, message)

    @asynccontextmanager
    async def subscribe_events(self, task_id: str, *, max_queue: int = 512):
        queue: asyncio.Queue = asyncio.Queue(max_queue)
        subscribers = self._event_subscribers.setdefault(task_id, set())
        subscribers.add(queue)
        try:
            yield queue
        finally:
            subscribers.discard(queue)
            if not subscribers:
                self._event_subscribers.pop(task_id, None)

    @asynccontextmanager
    async def subscribe_control(self, *, max_queue: int = 128):
        queue: asyncio.Queue = asyncio.Queue(max_queue)
        self._control_subscribers.add(queue)
        try:
            yield queue
        finally:
            self._control_subscribers.discard(queue)


class RedisBroker:
    """Redis Pub/Sub broker for separate API and Worker containers."""

    def __init__(self, url: str, password: str | None = None) -> None:
        self._url = url
        self._password = password or None
        self._client = None

    async def _get_client(self):
        if self._client is None:
            import redis.asyncio as aioredis

            self._client = aioredis.from_url(
                self._url, password=self._password, decode_responses=True
            )
        return self._client

    async def publish_event(self, task_id: str, frame: dict) -> None:
        try:
            client = await self._get_client()
            await client.publish(
                f"{_EVENT_CHANNEL_PREFIX}{task_id}",
                json.dumps(frame, ensure_ascii=False, default=str),
            )
        except Exception as exc:
            logger.warning("Could not publish live event for task %s: %s", task_id, exc)

    async def publish_control(self, task_id: str, action: str) -> None:
        try:
            client = await self._get_client()
            await client.publish(
                _CONTROL_CHANNEL,
                json.dumps({"task_id": task_id, "action": action}, ensure_ascii=False),
            )
        except Exception as exc:
            logger.warning("Could not publish control action for task %s: %s", task_id, exc)

    @asynccontextmanager
    async def _subscription(self, channel: str, *, max_queue: int):
        queue: asyncio.Queue = asyncio.Queue(max_queue)
        pubsub = None
        reader = None
        try:
            client = await self._get_client()
            pubsub = client.pubsub()
            await pubsub.subscribe(channel)
        except Exception as exc:
            logger.warning("Could not subscribe to Redis channel %s: %s", channel, exc)
            try:
                yield queue
            finally:
                if pubsub is not None:
                    try:
                        await pubsub.aclose()
                    except Exception:
                        pass
            return

        async def read_messages() -> None:
            try:
                async for message in pubsub.listen():
                    if message.get("type") != "message":
                        continue
                    data = message.get("data")
                    try:
                        decoded = json.loads(data)
                    except (TypeError, ValueError):
                        continue
                    if isinstance(decoded, dict):
                        _offer(queue, decoded)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning("Redis subscription %s stopped: %s", channel, exc)

        reader = asyncio.create_task(read_messages())
        try:
            yield queue
        finally:
            if reader is not None:
                reader.cancel()
                await asyncio.gather(reader, return_exceptions=True)
            try:
                await pubsub.unsubscribe(channel)
                await pubsub.aclose()
            except Exception:
                pass

    @asynccontextmanager
    async def subscribe_events(self, task_id: str, *, max_queue: int = 512):
        async with self._subscription(
            f"{_EVENT_CHANNEL_PREFIX}{task_id}", max_queue=max_queue
        ) as queue:
            yield queue

    @asynccontextmanager
    async def subscribe_control(self, *, max_queue: int = 128):
        async with self._subscription(_CONTROL_CHANNEL, max_queue=max_queue) as queue:
            yield queue


class TaskEventPublisher:
    """Non-blocking bridge from the task event loop to the shared realtime broker."""

    def __init__(self, broker, task_id: str, *, max_queue: int = 1024):
        self._broker = broker
        self._task_id = task_id
        self._queue: asyncio.Queue = asyncio.Queue(max_queue)
        self._runner = asyncio.create_task(self._run(), name=f"realtime-publisher:{task_id}")

    async def _run(self) -> None:
        while True:
            frame = await self._queue.get()
            if frame is None:
                return
            try:
                await self._broker.publish_event(self._task_id, frame)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning("Realtime publisher failed for %s: %s", self._task_id, exc)

    def enqueue(self, frame: dict) -> None:
        _offer(self._queue, frame)

    async def close(self) -> None:
        _offer(self._queue, None)
        try:
            await asyncio.wait_for(self._runner, timeout=5.0)
        except Exception:
            self._runner.cancel()
            await asyncio.gather(self._runner, return_exceptions=True)


_broker = None
_broker_key = None


def get_broker():
    global _broker, _broker_key
    settings = core_config.settings
    key = (settings.REDIS_URL, settings.REDIS_PASSWORD)
    if _broker is None or _broker_key != key:
        if key[0]:
            _broker = RedisBroker(key[0], key[1])
        else:
            _broker = MemoryBroker()
        _broker_key = key
    return _broker


def reset_broker() -> None:
    global _broker, _broker_key
    _broker = None
    _broker_key = None


async def publish_control(task_id: str, action: str = "cancel") -> None:
    await get_broker().publish_control(task_id, action)
