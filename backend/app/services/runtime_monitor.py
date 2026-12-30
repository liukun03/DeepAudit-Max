"""Runtime observability for the in-process analysis engine and managed sandboxes."""

from __future__ import annotations

import asyncio
import logging
import math
import os
import platform
import re
import time
from collections.abc import Mapping
from contextlib import suppress
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Literal

import psutil
from app.core.currency import get_usd_to_cny_rate, usd_to_cny
from app.models.agent_task import (
    AgentEvent,
    AgentTask,
    AgentTaskStatus,
    AgentTreeNode,
    EngineMode,
)
from app.models.project import Project
from app.models.user import User
from app.services.audit_engine.persistence import (
    _running_asyncio_tasks,
    worker_identity,
)
from app.services.task_queue import collect_queue_overview
from docker.errors import DockerException, InvalidVersion, NotFound
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

import docker

logger = logging.getLogger(__name__)

_RUNTIME_WINDOWS: dict[Literal["24h", "7d"], tuple[int, int]] = {
    "24h": (24, 1),
    "7d": (168, 6),
}
_ACTIVE_TASK_STATUSES = frozenset(
    {
        AgentTaskStatus.PENDING,
        AgentTaskStatus.INITIALIZING,
        AgentTaskStatus.RUNNING,
        AgentTaskStatus.PLANNING,
        AgentTaskStatus.INDEXING,
        AgentTaskStatus.ANALYZING,
        AgentTaskStatus.VERIFYING,
        AgentTaskStatus.REPORTING,
    }
)
_TERMINAL_TASK_STATUSES = frozenset(
    {
        AgentTaskStatus.COMPLETED,
        AgentTaskStatus.FAILED,
        AgentTaskStatus.CANCELLED,
    }
)
_MANAGED_LABEL = "deepaudit.managed"
_SERVICE_NAME_LABEL = "deepaudit.service"
_TASK_ID_LABEL = "deepaudit.task_id"
_RUN_ID_LABEL = "deepaudit.run_id"
_MANAGED_VALUE = "true"
_CONTAINER_ACTION_LABELS = {
    "start": "启动",
    "stop": "停止",
    "restart": "重启",
}
_SQL_IN_BATCH_SIZE = 500
_STATS_SAMPLE_INTERVAL_SECONDS = 0.2
_ISO_FRACTION = re.compile(r"^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d+)([+-]\d{2}:\d{2})$")


class RuntimeControlError(Exception):
    """Expected container-control error mapped directly to an HTTP response."""

    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def _as_utc(value: datetime | str | None) -> datetime | None:
    if isinstance(value, str):
        text = value.strip()
        if not text or text.startswith("0001-01-01"):
            return None
        if text.endswith("Z"):
            text = f"{text[:-1]}+00:00"
        # Docker may report nanosecond precision while datetime supports microseconds.
        match = _ISO_FRACTION.match(text)
        if match:
            text = f"{match.group(1)}{match.group(2)[:7]}{match.group(3)}"
        try:
            value = datetime.fromisoformat(text)
        except ValueError:
            return None
    if not isinstance(value, datetime):
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def _safe_int(value: Any, default: int = 0) -> int:
    try:
        number = int(value)
    except (TypeError, ValueError):
        return default
    return number if number >= 0 else default


def _safe_float(value: Any, default: float = 0.0) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    return number if number >= 0 else default


def _safe_mapping(value: Any) -> Mapping[str, Any]:
    return value if isinstance(value, Mapping) else {}


def _exception_detail(exc: Exception) -> str:
    return str(exc) or exc.__class__.__name__


def _runtime_platform() -> tuple[str, bool]:
    system = platform.system()
    display = {
        "Darwin": "macOS",
        "Linux": "Linux",
        "Windows": "Windows",
    }.get(system, system or "Unknown")
    is_container = Path("/.dockerenv").exists() or Path("/run/.containerenv").exists()
    if not is_container:
        try:
            cgroup = Path("/proc/1/cgroup").read_text(encoding="utf-8").lower()
        except OSError:
            cgroup = ""
        is_container = any(
            marker in cgroup for marker in ("docker", "kubepods", "containerd", "podman", "libpod")
        )
    return display, is_container


def _percent_value(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(number):
        return None
    return round(max(0.0, number), 2)


def _container_attrs(container: Any) -> Mapping[str, Any]:
    return _safe_mapping(getattr(container, "attrs", None))


def _container_labels(container: Any) -> Mapping[str, Any]:
    labels = getattr(container, "labels", None)
    if isinstance(labels, Mapping):
        return labels
    config = _safe_mapping(_container_attrs(container).get("Config"))
    return _safe_mapping(config.get("Labels"))


def _managed_container_kind(labels: Mapping[str, Any]) -> str | None:
    if labels.get(_MANAGED_LABEL) != _MANAGED_VALUE:
        return None
    if str(labels.get(_SERVICE_NAME_LABEL) or "").strip():
        return "service"
    return "sandbox"


def _parse_cpu_percent(stats: Any) -> float | None:
    payload = _safe_mapping(stats)
    cpu = _safe_mapping(payload.get("cpu_stats"))
    previous_cpu = _safe_mapping(payload.get("precpu_stats"))
    cpu_usage = _safe_mapping(cpu.get("cpu_usage"))
    previous_usage = _safe_mapping(previous_cpu.get("cpu_usage"))
    cpu_delta = _safe_int(cpu_usage.get("total_usage")) - _safe_int(
        previous_usage.get("total_usage")
    )
    system_delta = _safe_int(cpu.get("system_cpu_usage")) - _safe_int(
        previous_cpu.get("system_cpu_usage")
    )
    if cpu_delta < 0 or system_delta <= 0:
        return None
    online_cpus = _safe_int(cpu.get("online_cpus"))
    if online_cpus <= 0:
        online_cpus = len(cpu_usage.get("percpu_usage") or []) or 1
    return round((cpu_delta / system_delta) * online_cpus * 100, 2)


def _parse_memory_usage(stats: Any) -> tuple[int | None, int | None]:
    payload = _safe_mapping(stats)
    memory = _safe_mapping(payload.get("memory_stats"))
    if not memory:
        return None, None
    raw_usage = memory.get("usage")
    if raw_usage is None:
        return None, None
    usage = _safe_int(raw_usage)
    inner = _safe_mapping(memory.get("stats"))
    cache = _safe_int(inner.get("inactive_file") or inner.get("cache"))
    usage = max(0, usage - cache)
    limit = memory.get("limit")
    return usage, _safe_int(limit) if limit is not None else None


def _serialize_container(
    container: Any,
    checked_at: datetime,
    *,
    include_stats: bool,
    managed_kind: str | None = None,
    stats_payload: Mapping[str, Any] | None = None,
    stats_error: str | None = None,
) -> dict[str, Any]:
    attrs = _container_attrs(container)
    state = _safe_mapping(attrs.get("State"))
    config = _safe_mapping(attrs.get("Config"))
    labels = _container_labels(container)
    status = str(getattr(container, "status", None) or state.get("Status") or "unknown").lower()
    created_at = _as_utc(attrs.get("Created"))
    started_at = _as_utc(state.get("StartedAt"))
    uptime_seconds = None
    if status == "running" and started_at is not None:
        uptime_seconds = max(0, int((checked_at - started_at).total_seconds()))

    cpu_percent = None
    memory_usage_bytes = None
    memory_limit_bytes = None
    memory_percent = None
    metrics_error = stats_error
    if include_stats and status in {"running", "restarting"}:
        if metrics_error is None:
            try:
                stats = (
                    stats_payload if stats_payload is not None else container.stats(stream=False)
                )
                cpu_percent = _parse_cpu_percent(stats)
                memory_usage_bytes, memory_limit_bytes = _parse_memory_usage(stats)
                if memory_usage_bytes is not None and memory_limit_bytes:
                    memory_percent = round(memory_usage_bytes * 100 / memory_limit_bytes, 2)
            except Exception as exc:  # A single unhealthy container must not hide the fleet.
                logger.warning(
                    "Could not read stats for container %s: %s",
                    getattr(container, "id", "?"),
                    exc,
                )
                metrics_error = str(exc) or exc.__class__.__name__

    exit_code = state.get("ExitCode")
    inferred_kind = _managed_container_kind(labels) or "sandbox"
    kind = managed_kind if managed_kind in {"sandbox", "service"} else inferred_kind
    service = None
    if kind == "service":
        service = (
            str(
                labels.get(_SERVICE_NAME_LABEL) or labels.get("com.docker.compose.service") or ""
            ).strip()
            or None
        )
    health = _safe_mapping(state.get("Health"))
    health_status = str(health.get("Status") or "").strip().lower() or None
    if status not in {"running", "restarting"}:
        health_status = None
    return {
        "id": str(getattr(container, "id", None) or attrs.get("Id") or ""),
        "name": str(getattr(container, "name", None) or attrs.get("Name") or "").lstrip("/"),
        "kind": kind,
        "service": service,
        "status": status,
        "health_status": health_status,
        "image": str(config.get("Image") or ""),
        "task_id": labels.get(_TASK_ID_LABEL),
        "run_id": labels.get(_RUN_ID_LABEL),
        "created_at": created_at,
        "started_at": started_at,
        "uptime_seconds": uptime_seconds,
        "cpu_percent": cpu_percent,
        "memory_usage_bytes": memory_usage_bytes,
        "memory_limit_bytes": memory_limit_bytes,
        "memory_percent": memory_percent,
        "restart_count": _safe_int(state.get("RestartCount")),
        "exit_code": exit_code if isinstance(exit_code, int) else None,
        "metrics_error": metrics_error,
        "can_start": status in {"created", "exited"},
        "can_stop": status in {"running", "restarting"},
        "can_restart": status in {"running", "restarting"},
    }


def _cleanup_client(client: Any) -> None:
    close = getattr(client, "close", None)
    if callable(close):
        with suppress(Exception):
            close()


def _collect_container_stats(
    containers: list[Any],
) -> dict[str, tuple[Mapping[str, Any] | None, str | None]]:
    """Use two fast one-shot samples instead of Docker's slower default stats wait."""
    active = [
        container
        for container in containers
        if str(
            getattr(container, "status", None)
            or _safe_mapping(_container_attrs(container).get("State")).get("Status")
            or ""
        ).lower()
        in {"running", "restarting"}
    ]
    if not active:
        return {}

    results: dict[str, tuple[Mapping[str, Any] | None, str | None]] = {}
    first_samples: dict[str, tuple[Any, Mapping[str, Any]]] = {}
    for container in active:
        container_id = str(getattr(container, "id", None) or "")
        try:
            try:
                first = container.stats(stream=False, one_shot=True)
            except (InvalidVersion, TypeError):
                results[container_id] = (container.stats(stream=False), None)
                continue
            if not isinstance(first, Mapping):
                first = {}
            first_samples[container_id] = (container, first)
        except Exception as exc:
            detail = _exception_detail(exc)
            results[container_id] = (None, detail)
            logger.warning("Could not read stats for container %s: %s", container_id or "?", exc)

    if first_samples:
        time.sleep(_STATS_SAMPLE_INTERVAL_SECONDS)
        for container_id, (container, first) in first_samples.items():
            try:
                second = container.stats(stream=False, one_shot=True)
                if not isinstance(second, Mapping):
                    second = {}
                merged = dict(second)
                first_cpu = first.get("cpu_stats")
                if isinstance(first_cpu, Mapping):
                    merged["precpu_stats"] = first_cpu
                results[container_id] = (merged, None)
            except Exception as exc:
                results[container_id] = (None, _exception_detail(exc))
                logger.warning(
                    "Could not complete stats sample for container %s: %s",
                    container_id or "?",
                    exc,
                )

    return results


def _stats_for_container(
    stats_by_id: Mapping[str, tuple[Mapping[str, Any] | None, str | None]],
    container: Any,
) -> tuple[Mapping[str, Any] | None, str | None]:
    return stats_by_id.get(str(getattr(container, "id", None) or ""), (None, None))


def _collect_containers_sync(checked_at: datetime) -> dict[str, Any]:
    client = None
    try:
        client = docker.from_env()
        client.ping()
        containers = client.containers.list(
            all=True,
            filters={"label": f"{_MANAGED_LABEL}={_MANAGED_VALUE}"},
        )
        managed = [
            container
            for container in containers
            if _managed_container_kind(_container_labels(container)) == "sandbox"
        ]
        stats_by_id = _collect_container_stats(managed)
        serialized = []
        for container in managed:
            stats_payload, stats_error = _stats_for_container(stats_by_id, container)
            serialized.append(
                _serialize_container(
                    container,
                    checked_at,
                    include_stats=True,
                    managed_kind="sandbox",
                    stats_payload=stats_payload,
                    stats_error=stats_error,
                )
            )
        return {
            "available": True,
            "error": None,
            "containers": serialized,
            "running_containers": sum(
                item["status"] in {"running", "restarting"} for item in serialized
            ),
            "stopped_containers": sum(
                item["status"] not in {"running", "restarting"} for item in serialized
            ),
        }
    except Exception as exc:  # Docker is an optional external dependency for the overview.
        logger.warning("Docker runtime inspection unavailable: %s", exc)
        return {
            "available": False,
            "error": str(exc) or exc.__class__.__name__,
            "containers": [],
            "running_containers": 0,
            "stopped_containers": 0,
        }
    finally:
        _cleanup_client(client)


async def collect_sandbox_containers(checked_at: datetime | None = None) -> dict[str, Any]:
    checked_at = checked_at or datetime.now(UTC)
    return await asyncio.to_thread(_collect_containers_sync, checked_at)


def _collect_service_containers_sync(checked_at: datetime) -> dict[str, Any]:
    client = None
    try:
        client = docker.from_env()
        client.ping()
        containers = client.containers.list(
            all=True,
            filters={"label": f"{_MANAGED_LABEL}={_MANAGED_VALUE}"},
        )
        managed = [
            container
            for container in containers
            if _managed_container_kind(_container_labels(container)) == "service"
        ]
        stats_by_id = _collect_container_stats(managed)
        serialized = []
        for container in managed:
            stats_payload, stats_error = _stats_for_container(stats_by_id, container)
            serialized.append(
                _serialize_container(
                    container,
                    checked_at,
                    include_stats=True,
                    managed_kind="service",
                    stats_payload=stats_payload,
                    stats_error=stats_error,
                )
            )
        serialized.sort(key=lambda item: (item["service"] or item["name"]).lower())
        return {
            "available": True,
            "error": None,
            "services": serialized,
            "running_services": sum(
                item["status"] in {"running", "restarting"} for item in serialized
            ),
            "stopped_services": sum(
                item["status"] not in {"running", "restarting"} for item in serialized
            ),
        }
    except Exception as exc:
        logger.warning("Docker service inspection unavailable: %s", exc)
        return {
            "available": False,
            "error": str(exc) or exc.__class__.__name__,
            "services": [],
            "running_services": 0,
            "stopped_services": 0,
        }
    finally:
        _cleanup_client(client)


async def collect_service_containers(
    checked_at: datetime | None = None,
) -> dict[str, Any]:
    checked_at = checked_at or datetime.now(UTC)
    return await asyncio.to_thread(_collect_service_containers_sync, checked_at)


def _control_container_sync(container_id: str, action: str) -> dict[str, Any]:
    if action not in _CONTAINER_ACTION_LABELS:
        raise RuntimeControlError(400, f"不支持的容器操作: {action}")

    try:
        client = docker.from_env()
    except (DockerException, OSError) as exc:
        raise RuntimeControlError(503, f"Docker 服务不可用: {exc}") from exc

    try:
        try:
            container = client.containers.get(container_id)
        except NotFound as exc:
            raise RuntimeControlError(404, "容器不存在") from exc
        except (DockerException, OSError) as exc:
            raise RuntimeControlError(503, f"Docker 服务不可用: {exc}") from exc

        labels = _container_labels(container)
        kind = _managed_container_kind(labels)
        if kind is None:
            raise RuntimeControlError(403, "只允许操作 DeepAudit 托管的容器")

        try:
            if action == "start":
                container.start()
            elif action == "stop":
                container.stop()
            elif action == "restart":
                container.restart()
            else:
                raise ValueError(f"Unsupported container action: {action}")
        except NotFound as exc:
            raise RuntimeControlError(404, "容器不存在") from exc
        except (DockerException, OSError) as exc:
            label = _CONTAINER_ACTION_LABELS[action]
            raise RuntimeControlError(409, f"容器{label}失败: {exc}") from exc

        with suppress(Exception):
            container.reload()
        stats_by_id = _collect_container_stats([container]) if action == "start" else {}
        stats_payload, stats_error = _stats_for_container(stats_by_id, container)
        return _serialize_container(
            container,
            datetime.now(UTC),
            include_stats=action == "start",
            managed_kind=kind,
            stats_payload=stats_payload,
            stats_error=stats_error,
        )
    finally:
        _cleanup_client(client)


async def control_managed_container(container_id: str, action: str) -> dict[str, Any]:
    if not container_id or len(container_id) > 128:
        raise RuntimeControlError(400, "无效的容器 ID")
    return await asyncio.to_thread(_control_container_sync, container_id, action)


def _collect_resources_sync(checked_at: datetime | None = None) -> dict[str, Any]:
    now = checked_at or datetime.now(UTC)
    errors: list[str] = []
    pid = os.getpid()
    runtime_platform, is_container = _runtime_platform()

    process = None
    process_cpu_baseline = False
    try:
        process = psutil.Process(pid)
        process.cpu_percent(interval=None)
        process_cpu_baseline = True
    except Exception as exc:
        errors.append(f"process: {_exception_detail(exc)}")

    cpu_count = None
    cpu_percent = None
    try:
        cpu_count = psutil.cpu_count(logical=True)
        cpu_percent = _percent_value(psutil.cpu_percent(interval=0.1))
    except Exception as exc:
        errors.append(f"cpu: {_exception_detail(exc)}")

    memory_used_bytes = None
    memory_total_bytes = None
    memory_percent = None
    try:
        memory = psutil.virtual_memory()
        memory_total_bytes = _safe_int(getattr(memory, "total", None))
        available_bytes = getattr(memory, "available", None)
        if available_bytes is not None and memory_total_bytes > 0:
            memory_used_bytes = max(
                0,
                memory_total_bytes - _safe_int(available_bytes),
            )
        else:
            memory_used_bytes = _safe_int(getattr(memory, "used", None))
        memory_percent = _percent_value(getattr(memory, "percent", None))
        if memory_percent is None and memory_total_bytes > 0:
            memory_percent = _percent_value(memory_used_bytes * 100 / memory_total_bytes)
    except Exception as exc:
        errors.append(f"memory: {_exception_detail(exc)}")

    disk_path = os.getcwd()
    if not disk_path or os.path.normpath(disk_path) == os.path.normpath(os.sep):
        disk_path = os.path.abspath(os.sep)
    disk_used_bytes = None
    disk_total_bytes = None
    disk_percent = None
    try:
        disk = psutil.disk_usage(disk_path)
        disk_total_bytes = _safe_int(getattr(disk, "total", None))
        disk_used_bytes = _safe_int(getattr(disk, "used", None))
        if disk_total_bytes > 0:
            disk_percent = _percent_value(disk_used_bytes * 100 / disk_total_bytes)
    except Exception as exc:
        errors.append(f"disk: {_exception_detail(exc)}")

    load_average = None
    try:
        load_average = [round(max(0.0, float(item)), 2) for item in psutil.getloadavg()]
    except (AttributeError, OSError, RuntimeError):
        pass
    except Exception as exc:
        errors.append(f"load: {_exception_detail(exc)}")

    process_cpu_percent = None
    process_memory_usage_bytes = None
    process_threads = None
    process_uptime_seconds = None
    if process is not None:
        if process_cpu_baseline:
            try:
                process_cpu_percent = _percent_value(process.cpu_percent(interval=None))
            except Exception as exc:
                errors.append(f"process cpu: {_exception_detail(exc)}")
        try:
            process_memory_usage_bytes = _safe_int(process.memory_info().rss)
        except Exception as exc:
            errors.append(f"process memory: {_exception_detail(exc)}")
        try:
            process_threads = _safe_int(process.num_threads())
        except Exception as exc:
            errors.append(f"process threads: {_exception_detail(exc)}")
        try:
            created_at = float(process.create_time())
            process_uptime_seconds = max(0, int(now.timestamp() - created_at))
        except Exception as exc:
            errors.append(f"process uptime: {_exception_detail(exc)}")

    available = any(value is not None for value in (cpu_percent, memory_percent, disk_percent))
    return {
        "available": available,
        "error": "; ".join(errors) or None,
        "platform": runtime_platform,
        "is_container": is_container,
        "cpu_percent": cpu_percent,
        "cpu_count": cpu_count,
        "memory_used_bytes": memory_used_bytes,
        "memory_total_bytes": memory_total_bytes,
        "memory_percent": memory_percent,
        "disk_path": disk_path,
        "disk_used_bytes": disk_used_bytes,
        "disk_total_bytes": disk_total_bytes,
        "disk_percent": disk_percent,
        "load_average": load_average if len(load_average or []) == 3 else None,
        "backend_process": {
            "pid": pid,
            "cpu_percent": process_cpu_percent,
            "memory_usage_bytes": process_memory_usage_bytes,
            "threads": process_threads,
            "uptime_seconds": process_uptime_seconds,
        },
    }


async def collect_runtime_resources(
    checked_at: datetime | None = None,
) -> dict[str, Any]:
    now = checked_at or datetime.now(UTC)
    return await asyncio.to_thread(_collect_resources_sync, now)


def _collect_engine_status() -> dict[str, Any]:
    identity = worker_identity()
    active_workers = sum(
        not task.done()
        for task in _running_asyncio_tasks.values()
        if isinstance(task, asyncio.Task)
    )
    return {
        "status": "active" if active_workers else "idle",
        "version": "v2",
        "worker_instance": str(identity["worker_instance"]),
        "worker_pid": identity["worker_pid"],
        "supported_modes": [
            EngineMode.STANDARD,
            EngineMode.DEEP_JOERN,
            EngineMode.DEEP_CODEQL,
        ],
    }


def _plan_active_duration(task: AgentTask) -> int | None:
    plan = task.audit_plan if isinstance(task.audit_plan, Mapping) else {}
    value = plan.get("active_duration_ms")
    if isinstance(value, bool) or value is None:
        return None
    try:
        duration = int(value)
    except (TypeError, ValueError):
        return None
    return duration if duration >= 0 else None


def _active_duration_ms(
    task: AgentTask,
    fallback: Mapping[str, int],
    now: datetime,
    *,
    include_live: bool,
) -> int | None:
    duration = _plan_active_duration(task)
    if duration is None:
        duration = fallback.get(task.id)
    if duration is None:
        return None
    if include_live and task.status == AgentTaskStatus.RUNNING:
        plan = task.audit_plan if isinstance(task.audit_plan, Mapping) else {}
        anchor = _as_utc(plan.get("run_started_at"))
        if anchor is not None:
            duration += max(0, int((now - anchor).total_seconds() * 1000))
    return duration


def _terminal_at(task: AgentTask) -> datetime | None:
    return _as_utc(task.completed_at or task.updated_at or task.created_at)


async def _orchestrator_durations(
    db: AsyncSession,
    task_ids: set[str],
) -> dict[str, int]:
    if not task_ids:
        return {}
    durations: dict[str, int] = {}
    ordered = sorted(task_ids)
    for offset in range(0, len(ordered), _SQL_IN_BATCH_SIZE):
        batch = ordered[offset : offset + _SQL_IN_BATCH_SIZE]
        rows = await db.execute(
            select(AgentTreeNode.task_id, AgentTreeNode.duration_ms).where(
                AgentTreeNode.task_id.in_(batch),
                AgentTreeNode.agent_id == "orchestrator",
            )
        )
        for task_id, duration in rows:
            if duration is not None and duration >= 0:
                durations[task_id] = int(duration)
    return durations


async def _average_tool_latency(
    db: AsyncSession,
    task_ids: set[str],
) -> tuple[float | None, int]:
    if not task_ids:
        return None, 0
    duration_total = 0
    sample_count = 0
    ordered = sorted(task_ids)
    for offset in range(0, len(ordered), _SQL_IN_BATCH_SIZE):
        batch = ordered[offset : offset + _SQL_IN_BATCH_SIZE]
        result = await db.execute(
            select(
                func.sum(AgentEvent.tool_duration_ms),
                func.count(AgentEvent.id),
            ).where(
                AgentEvent.task_id.in_(batch),
                AgentEvent.tool_duration_ms.is_not(None),
            )
        )
        total, count = result.one()
        duration_total += int(total or 0)
        sample_count += int(count or 0)
    if sample_count == 0:
        return None, 0
    return round(duration_total / sample_count, 2), sample_count


def _percent(part: int, total: int) -> float:
    return round(part * 100 / total, 2) if total else 0.0


def _display_name(*candidates: str | None) -> str | None:
    for candidate in candidates:
        if isinstance(candidate, str) and candidate.strip():
            return candidate.strip()
    return None


async def enrich_sandbox_container_metadata(
    db: AsyncSession,
    containers: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    if not containers:
        return containers

    task_ids = sorted(
        {
            str(container.get("task_id") or "").strip()
            for container in containers
            if str(container.get("task_id") or "").strip()
        }
    )
    metadata_by_task_id: dict[str, dict[str, Any]] = {}
    for offset in range(0, len(task_ids), _SQL_IN_BATCH_SIZE):
        batch = task_ids[offset : offset + _SQL_IN_BATCH_SIZE]
        rows = await db.execute(
            select(
                AgentTask.id,
                AgentTask.name,
                AgentTask.project_id,
                AgentTask.created_by,
                Project.name,
                User.username,
                User.email,
                User.full_name,
            )
            .select_from(AgentTask)
            .outerjoin(Project, AgentTask.project_id == Project.id)
            .outerjoin(User, AgentTask.created_by == User.id)
            .where(AgentTask.id.in_(batch))
        )
        for (
            task_id,
            task_name,
            project_id,
            created_by,
            project_name,
            username,
            email,
            full_name,
        ) in rows:
            metadata_by_task_id[task_id] = {
                "task_name": _display_name(task_name),
                "project_id": project_id,
                "project_name": _display_name(project_name),
                "created_by": created_by,
                "created_by_name": _display_name(full_name, username, email),
            }

    enriched: list[dict[str, Any]] = []
    for container in containers:
        task_id = str(container.get("task_id") or "").strip() or None
        metadata = metadata_by_task_id.get(task_id or "", {})
        enriched.append(
            {
                **container,
                "task_name": metadata.get("task_name"),
                "project_id": metadata.get("project_id"),
                "project_name": metadata.get("project_name"),
                "created_by": metadata.get("created_by"),
                "created_by_name": metadata.get("created_by_name"),
            }
        )
    return enriched


async def _collect_database_runtime(
    db: AsyncSession,
    now: datetime,
) -> dict[str, Any]:
    max_window_hours = max(hours for hours, _ in _RUNTIME_WINDOWS.values())
    since = now - timedelta(hours=max_window_hours)
    terminal_at = func.coalesce(
        AgentTask.completed_at,
        AgentTask.updated_at,
        AgentTask.created_at,
    )
    terminal_tasks = (
        await db.scalars(
            select(AgentTask)
            .where(
                AgentTask.engine_version == "v2",
                AgentTask.status.in_(_TERMINAL_TASK_STATUSES),
                terminal_at >= since,
            )
            .order_by(terminal_at.asc())
        )
    ).all()
    active_tasks = (
        await db.scalars(
            select(AgentTask)
            .where(AgentTask.status.in_(_ACTIVE_TASK_STATUSES))
            .order_by(
                func.coalesce(
                    AgentTask.started_at,
                    AgentTask.updated_at,
                    AgentTask.created_at,
                ).desc()
            )
        )
    ).all()

    fallback_ids = {
        task.id for task in (*terminal_tasks, *active_tasks) if _plan_active_duration(task) is None
    }
    fallback_durations = await _orchestrator_durations(db, fallback_ids)
    project_ids = {task.project_id for task in active_tasks}
    project_names: dict[str, str] = {}
    if project_ids:
        rows = await db.execute(select(Project.id, Project.name).where(Project.id.in_(project_ids)))
        project_names = dict(rows.all())

    performance_windows: dict[str, Any] = {}
    for window, _ in _RUNTIME_WINDOWS.items():
        window_since, _, _ = _window_bounds(window, now)
        window_tasks = [
            task
            for task in terminal_tasks
            if (ended_at := _terminal_at(task)) is not None and ended_at >= window_since
        ]
        tool_latency, tool_latency_samples = await _average_tool_latency(
            db,
            {task.id for task in window_tasks},
        )
        performance_windows[window] = _build_performance_window(
            window,
            now,
            window_tasks,
            fallback_durations,
            tool_latency,
            tool_latency_samples,
        )

    active_snapshots = []
    for task in active_tasks:
        duration = _active_duration_ms(task, fallback_durations, now, include_live=True)
        active_snapshots.append(
            {
                "id": task.id,
                "name": task.name,
                "project_id": task.project_id,
                "project_name": project_names.get(task.project_id),
                "status": task.status,
                "current_phase": task.current_phase,
                "progress_percentage": round(float(task.progress_percentage), 1),
                "engine_mode": task.engine_mode or EngineMode.STANDARD,
                "tokens_used": _safe_int(task.tokens_used),
                "tool_calls_count": _safe_int(task.tool_calls_count),
                "active_duration_ms": duration,
                "started_at": _as_utc(task.started_at),
                "updated_at": _as_utc(task.updated_at or task.created_at),
            }
        )

    return {
        "performance_windows": performance_windows,
        "active_task_count": sum(task.status != AgentTaskStatus.PENDING for task in active_tasks),
        "queued_task_count": sum(task.status == AgentTaskStatus.PENDING for task in active_tasks),
        "active_tasks": active_snapshots,
    }


def _window_bounds(
    window: Literal["24h", "7d"],
    now: datetime,
) -> tuple[datetime, int, int]:
    """Return aligned window bounds and bucket geometry.

    Buckets start on natural clock boundaries (hourly for 24h, every 6 hours
    for 7d) and include the current partial bucket.
    """
    window_hours, bucket_hours = _RUNTIME_WINDOWS[window]
    bucket_seconds = bucket_hours * 3600
    epoch = int(now.timestamp())
    bucket_end_epoch = (epoch // bucket_seconds + 1) * bucket_seconds
    bucket_end = datetime.fromtimestamp(bucket_end_epoch, tz=UTC)
    since = bucket_end - timedelta(hours=window_hours)
    return since, bucket_seconds, window_hours // bucket_hours


def _build_performance_window(
    window: Literal["24h", "7d"],
    now: datetime,
    terminal_tasks: list[AgentTask],
    fallback_durations: Mapping[str, int],
    tool_latency: float | None,
    tool_latency_samples: int,
) -> dict[str, Any]:
    window_hours, _ = _RUNTIME_WINDOWS[window]
    since, bucket_seconds, bucket_count = _window_bounds(window, now)
    bucket_hours = bucket_seconds // 3600

    buckets = [
        {
            "bucket_start": since + timedelta(hours=index * bucket_hours),
            "tokens_used": 0,
            "tool_calls": 0,
            "completed_tasks": 0,
            "failed_tasks": 0,
            "cancelled_tasks": 0,
            "_duration_total": 0,
            "_duration_samples": 0,
        }
        for index in range(bucket_count)
    ]

    completed = 0
    failed = 0
    cancelled = 0
    tokens_total = 0
    completion_tokens_total = 0
    tool_calls_total = 0
    cost_total = 0.0
    costed_tasks = 0
    duration_total = 0
    duration_samples = 0
    for task in terminal_tasks:
        duration = _active_duration_ms(task, fallback_durations, now, include_live=False)
        tokens = _safe_int(task.tokens_used)
        completion_tokens = _safe_int(task.tokens_completion)
        tool_calls = _safe_int(task.tool_calls_count)
        tokens_total += tokens
        completion_tokens_total += completion_tokens
        tool_calls_total += tool_calls
        if task.estimated_cost_usd is not None:
            cost_total += _safe_float(task.estimated_cost_usd)
            costed_tasks += 1
        if duration is not None:
            duration_total += duration
            duration_samples += 1
        if task.status == AgentTaskStatus.COMPLETED:
            completed += 1
        elif task.status == AgentTaskStatus.FAILED:
            failed += 1
        elif task.status == AgentTaskStatus.CANCELLED:
            cancelled += 1

        ended_at = _terminal_at(task)
        if ended_at is not None:
            bucket_index = min(
                bucket_count - 1,
                max(0, int((ended_at - since).total_seconds() // bucket_seconds)),
            )
            bucket = buckets[bucket_index]
            bucket["tokens_used"] += tokens
            bucket["tool_calls"] += tool_calls
            if task.status == AgentTaskStatus.COMPLETED:
                bucket["completed_tasks"] += 1
            elif task.status == AgentTaskStatus.FAILED:
                bucket["failed_tasks"] += 1
            elif task.status == AgentTaskStatus.CANCELLED:
                bucket["cancelled_tasks"] += 1
            if duration is not None:
                bucket["_duration_total"] += duration
                bucket["_duration_samples"] += 1

    for bucket in buckets:
        samples = bucket.pop("_duration_samples")
        duration_sum = bucket.pop("_duration_total")
        bucket["avg_active_duration_ms"] = round(duration_sum / samples) if samples else None
    duration_minutes = duration_total / 60_000
    tokens_per_minute = round(tokens_total / duration_minutes, 2) if duration_minutes > 0 else 0.0
    output_tokens_per_minute = (
        round(completion_tokens_total / duration_minutes, 2) if duration_minutes > 0 else 0.0
    )
    terminal_count = len(terminal_tasks)

    return {
        "performance": {
            "window_hours": window_hours,
            "total_tasks": terminal_count,
            "completed_tasks": completed,
            "failed_tasks": failed,
            "cancelled_tasks": cancelled,
            "success_rate": _percent(completed, terminal_count),
            "failure_rate": _percent(failed, terminal_count),
            "tokens_used": tokens_total,
            "tokens_completion": completion_tokens_total,
            "tokens_per_minute": tokens_per_minute,
            "output_tokens_per_minute": output_tokens_per_minute,
            "estimated_cost_usd": round(cost_total, 6),
            "estimated_cost_cny": usd_to_cny(cost_total),
            "usd_to_cny_rate": get_usd_to_cny_rate(),
            "costed_tasks": costed_tasks,
            "active_duration_ms_total": duration_total,
            "avg_active_duration_ms": round(duration_total / duration_samples)
            if duration_samples
            else None,
            "duration_sample_count": duration_samples,
            "tool_calls_total": tool_calls_total,
            "avg_tool_duration_ms": tool_latency,
            "tool_latency_samples": tool_latency_samples,
        },
        "performance_trend": buckets,
    }


async def collect_runtime_snapshot(
    db: AsyncSession,
) -> dict[str, Any]:
    now = datetime.now(UTC)
    docker_status, service_status, database_runtime, resources = await asyncio.gather(
        collect_sandbox_containers(now),
        collect_service_containers(now),
        _collect_database_runtime(db, now),
        collect_runtime_resources(now),
    )
    containers = await enrich_sandbox_container_metadata(
        db,
        docker_status.pop("containers"),
    )
    services = service_status.pop("services")
    docker_status.update(
        {
            "running_services": service_status["running_services"],
            "stopped_services": service_status["stopped_services"],
            "unhealthy_services": sum(
                item["status"] in {"running", "restarting"} and item["health_status"] == "unhealthy"
                for item in services
            ),
        }
    )
    queue_overview = await collect_queue_overview(db, now=now)
    return {
        "checked_at": now,
        "engine": _collect_engine_status(),
        "docker": docker_status,
        "resources": resources,
        "containers": containers,
        "services": services,
        "queue": queue_overview,
        **database_runtime,
    }
