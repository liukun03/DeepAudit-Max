"""Durable queue consumer for the container production deployment.

Run with ``python -m app.worker``. API containers only enqueue jobs; this process owns
long-running audits, fast scans, instant analyses and Docker sandbox containers.
"""

from __future__ import annotations

import asyncio
import logging
import signal
import time
from contextlib import suppress

import app.core.config as core_config
from app.db.session import AsyncSessionLocal
from app.models.task_job import TaskJobKind, TaskJobStatus
from app.services.audit_engine.persistence import request_task_cancel, worker_presence
from app.services.log_retention import log_retention_loop
from app.services.realtime import get_broker
from app.services.sandbox_cleanup import cleanup_loop
from app.services.system_settings import (
    load_runtime_log_settings,
    load_runtime_model_allowed_endpoints,
)
from app.services.task_execution import execute_claimed_job
from app.services.task_queue import (
    claim_next_job,
    finish_job,
    mark_job_task_failed,
    new_worker_id,
    recover_expired_jobs,
    renew_lease,
)
from app.services.task_retention import retention_loop

logger = logging.getLogger(__name__)


async def _renew_loop(job, session_factory, worker_id, lease_stop: asyncio.Event) -> None:
    settings = core_config.settings
    interval = max(1.0, settings.WORKER_LEASE_SECONDS / 3)
    while not lease_stop.is_set():
        try:
            await asyncio.wait_for(lease_stop.wait(), timeout=interval)
            return
        except TimeoutError:
            pass
        try:
            renewed = await renew_lease(session_factory, job.id, worker_id)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("Could not renew lease for job %s: %s", job.id, exc)
            continue
        if not renewed:
            logger.warning("Lost lease for job %s; stopping lease renewal", job.id)
            return


async def _run_claimed_job(job, session_factory, worker_id, cancel_events) -> None:
    cancel_event = asyncio.Event()
    cancel_events[job.task_id] = cancel_event
    lease_stop = asyncio.Event()
    renewer = asyncio.create_task(
        _renew_loop(job, session_factory, worker_id, lease_stop),
        name=f"job-lease:{job.id}",
    )
    status = TaskJobStatus.SUCCEEDED
    error: str | None = None
    try:
        await execute_claimed_job(job, session_factory, cancel_event)
    except asyncio.CancelledError:
        status = TaskJobStatus.FAILED
        error = "worker stopped before completion"
        raise
    except Exception as exc:
        status = TaskJobStatus.FAILED
        error = str(exc) or type(exc).__name__
        logger.exception("Task job %s (%s) failed: %s", job.id, job.kind, exc)
    finally:
        lease_stop.set()
        renewer.cancel()
        with suppress(BaseException):
            await asyncio.gather(renewer, return_exceptions=True)
        if cancel_events.get(job.task_id) is cancel_event:
            cancel_events.pop(job.task_id, None)
        if status != TaskJobStatus.SUCCEEDED:
            with suppress(BaseException):
                await asyncio.shield(
                    mark_job_task_failed(
                        session_factory,
                        job,
                        "任务执行中断，可点击断点续跑从最近检查点恢复"
                        if job.kind == "agent_audit"
                        else error,
                    )
                )
        with suppress(BaseException):
            await asyncio.shield(
                finish_job(session_factory, job.id, worker_id, status=status, error=error)
            )


async def run_worker_once(
    session_factory=AsyncSessionLocal,
    *,
    worker_id: str | None = None,
    cancel_events: dict | None = None,
) -> bool:
    """Claim and execute at most one job. Returns whether a job was processed."""
    worker_id = worker_id or new_worker_id()
    cancel_events = cancel_events if cancel_events is not None else {}
    job = await claim_next_job(session_factory, worker_id)
    if job is None:
        return False
    await _run_claimed_job(job, session_factory, worker_id, cancel_events)
    return True


def slot_plan(total: int, interactive: int) -> tuple[int, int]:
    """Return (general_slots, interactive_slots) for the configured concurrency.

    A single slot is never exclusively reserved so Agent audits always have capacity.
    Interactive slots only consume instant analysis jobs and guarantee they do not wait
    behind long Agent audits when all general slots are busy.
    """
    total = max(1, int(total))
    if total == 1:
        return 1, 0
    reserved = max(0, min(int(interactive), total - 1))
    return total - reserved, reserved


async def _worker_loop(
    index: int,
    session_factory,
    worker_id: str,
    stop_event: asyncio.Event,
    cancel_events: dict,
    kinds: tuple[str, ...] | None = None,
) -> None:
    poll = core_config.settings.WORKER_POLL_INTERVAL_SECONDS
    while not stop_event.is_set():
        try:
            job = await claim_next_job(session_factory, worker_id, kinds=kinds)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("Worker %d could not claim a job: %s", index, exc)
            job = None
        if job is None:
            try:
                await asyncio.wait_for(stop_event.wait(), timeout=poll)
            except TimeoutError:
                continue
            continue
        await _run_claimed_job(job, session_factory, worker_id, cancel_events)


async def _control_listener(broker, stop_event: asyncio.Event, cancel_events: dict) -> None:
    try:
        async with broker.subscribe_control() as queue:
            while not stop_event.is_set():
                try:
                    message = await asyncio.wait_for(queue.get(), timeout=1.0)
                except TimeoutError:
                    continue
                if not isinstance(message, dict) or message.get("action") != "cancel":
                    continue
                task_id = message.get("task_id")
                if not isinstance(task_id, str) or not task_id:
                    continue
                event = cancel_events.get(task_id)
                if event is not None:
                    event.set()
                request_task_cancel(task_id)
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        logger.warning("Worker control listener stopped: %s", exc)


async def _heartbeat_loop(stop_event: asyncio.Event) -> None:
    settings = core_config.settings
    path = settings.WORKER_HEARTBEAT_PATH
    while not stop_event.is_set():
        try:
            with open(path, "w", encoding="utf-8") as handle:
                handle.write(str(int(time.time())))
        except OSError as exc:
            logger.warning("Could not write worker heartbeat %s: %s", path, exc)
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=settings.WORKER_HEARTBEAT_SECONDS)
        except TimeoutError:
            continue


async def _runtime_settings_loop(stop_event: asyncio.Event) -> None:
    """Keep DB-backed model endpoint allowlists fresh in the Worker process."""
    interval = max(5.0, float(core_config.settings.WORKER_HEARTBEAT_SECONDS))
    while not stop_event.is_set():
        try:
            async with AsyncSessionLocal() as db:
                await load_runtime_model_allowed_endpoints(db)
                await load_runtime_log_settings(db)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("Could not refresh runtime settings: %s", exc)
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=interval)
            return
        except TimeoutError:
            continue


async def _reaper_loop(stop_event: asyncio.Event) -> None:
    interval = max(5.0, core_config.settings.WORKER_LEASE_SECONDS / 2)
    while not stop_event.is_set():
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=interval)
            return
        except TimeoutError:
            pass
        try:
            await recover_expired_jobs(AsyncSessionLocal)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("Expired job recovery failed: %s", exc)


async def main() -> int:
    logging.basicConfig(level=logging.INFO)
    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
    settings = core_config.settings
    if settings.TASK_EXECUTION_MODE != "queue":
        logger.warning(
            "Worker started while TASK_EXECUTION_MODE=%s; set it to 'queue' in production.",
            settings.TASK_EXECUTION_MODE,
        )
    if not settings.REDIS_URL:
        logger.warning(
            "REDIS_URL is not configured; cross-process SSE/cancel broadcasts are disabled."
        )

    stop_event = asyncio.Event()
    try:
        loop = asyncio.get_running_loop()
        for sig in (signal.SIGTERM, signal.SIGINT):
            loop.add_signal_handler(sig, stop_event.set)
    except (NotImplementedError, RuntimeError):
        pass

    worker_id = new_worker_id()
    cancel_events: dict[str, asyncio.Event] = {}
    broker = get_broker()

    async with AsyncSessionLocal() as db, worker_presence(db):
        try:
            await recover_expired_jobs(AsyncSessionLocal)
        except Exception as exc:
            logger.warning("Startup recovery of expired jobs failed: %s", exc)
        try:
            async with AsyncSessionLocal() as db:
                await load_runtime_model_allowed_endpoints(db)
                await load_runtime_log_settings(db)
        except Exception as exc:
            logger.warning("Startup runtime settings load failed: %s", exc)

        background_tasks = [
            asyncio.create_task(
                _control_listener(broker, stop_event, cancel_events),
                name="worker-control",
            ),
            asyncio.create_task(_heartbeat_loop(stop_event), name="worker-heartbeat"),
            asyncio.create_task(_runtime_settings_loop(stop_event), name="worker-settings"),
            asyncio.create_task(_reaper_loop(stop_event), name="worker-reaper"),
            asyncio.create_task(
                cleanup_loop(AsyncSessionLocal, stop_event), name="sandbox-cleanup"
            ),
            asyncio.create_task(
                retention_loop(AsyncSessionLocal, stop_event), name="task-retention"
            ),
            asyncio.create_task(
                log_retention_loop(AsyncSessionLocal, stop_event), name="log-retention"
            ),
        ]
        general_slots, interactive_slots = slot_plan(
            settings.WORKER_CONCURRENCY, settings.WORKER_INTERACTIVE_CONCURRENCY
        )
        loops = [
            asyncio.create_task(
                _worker_loop(
                    index, AsyncSessionLocal, worker_id, stop_event, cancel_events, kinds=None
                ),
                name=f"worker-general-{index}",
            )
            for index in range(general_slots)
        ]
        loops.extend(
            asyncio.create_task(
                _worker_loop(
                    index,
                    AsyncSessionLocal,
                    worker_id,
                    stop_event,
                    cancel_events,
                    kinds=(TaskJobKind.INSTANT_ANALYSIS, TaskJobKind.FILE_SCAN),
                ),
                name=f"worker-interactive-{index}",
            )
            for index in range(interactive_slots)
        )
        logger.info(
            "DeepAudit worker %s started with general_slots=%d interactive_slots=%d",
            worker_id,
            general_slots,
            interactive_slots,
        )
        try:
            await stop_event.wait()
            logger.info("Worker shutting down; waiting for active jobs...")
            done, pending = await asyncio.wait(
                loops, timeout=settings.WORKER_SHUTDOWN_TIMEOUT_SECONDS
            )
            for task in pending:
                task.cancel()
            if pending:
                await asyncio.gather(*pending, return_exceptions=True)
        finally:
            stop_event.set()
            for task in background_tasks:
                task.cancel()
            await asyncio.gather(*loops, *background_tasks, return_exceptions=True)
    logger.info("DeepAudit worker stopped")
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
