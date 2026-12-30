"""Administrator runtime monitoring and managed sandbox controls."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest
from app.core import security
from app.models import (
    AgentEvent,
    AgentTask,
    AgentTaskPhase,
    AgentTaskStatus,
    AgentTreeNode,
    EngineMode,
    Project,
    User,
)
from app.services import runtime_monitor


def _auth(user_id: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {security.create_access_token(user_id)}"}


class FakeContainer:
    def __init__(
        self,
        container_id: str,
        *,
        labels: dict[str, str],
        status: str = "running",
        stats: dict[str, Any] | None = None,
        stats_sequence: list[dict[str, Any]] | None = None,
        stats_error: Exception | None = None,
        image: str = "deepaudit/sandbox:latest",
        health_status: str | None = None,
    ):
        started_at = "2026-05-10T10:00:00.123456789Z" if status == "running" else None
        self.id = container_id
        self.name = f"deepaudit-{container_id}"
        self.status = status
        self.labels = labels
        state: dict[str, Any] = {
            "Status": status,
            "StartedAt": started_at,
            "ExitCode": 0,
            "RestartCount": 1,
        }
        if health_status is not None:
            state["Health"] = {"Status": health_status}
        self.attrs = {
            "Id": container_id,
            "Created": "2026-05-10T09:50:00.987654321Z",
            "Config": {
                "Image": image,
                "Labels": labels,
            },
            "State": state,
        }
        self._stats = stats
        self._stats_sequence = list(stats_sequence or [])
        self._stats_error = stats_error
        self.calls: list[str] = []
        self.stats_calls: list[dict[str, Any]] = []

    def stats(self, *, stream: bool = False, one_shot: bool | None = None) -> dict[str, Any]:
        assert stream is False
        self.stats_calls.append({"stream": stream, "one_shot": one_shot})
        if self._stats_error:
            raise self._stats_error
        if self._stats_sequence:
            return self._stats_sequence.pop(0)
        return self._stats or {}

    def start(self) -> None:
        self.calls.append("start")
        self.status = "running"
        self.attrs["State"]["Status"] = "running"
        self.attrs["State"]["StartedAt"] = "2026-05-10T11:30:00Z"

    def stop(self) -> None:
        self.calls.append("stop")
        self.status = "exited"
        self.attrs["State"]["Status"] = "exited"
        self.attrs["State"]["StartedAt"] = "2026-05-10T11:30:00Z"

    def restart(self) -> None:
        self.calls.append("restart")
        self.status = "running"
        self.attrs["State"]["Status"] = "running"
        self.attrs["State"]["StartedAt"] = "2026-05-10T11:35:00Z"

    def reload(self) -> None:
        self.calls.append("reload")


class FakeContainers:
    def __init__(self, containers: list[FakeContainer]):
        self._containers = containers
        self.list_calls: list[dict[str, Any]] = []
        self.get_calls: list[str] = []

    def list(self, **kwargs: Any) -> list[FakeContainer]:
        self.list_calls.append(kwargs)
        return list(self._containers)

    def get(self, container_id: str) -> FakeContainer:
        self.get_calls.append(container_id)
        for container in self._containers:
            if container.id == container_id:
                return container
        raise _missing_container()


class FakeDockerClient:
    def __init__(self, containers: list[FakeContainer]):
        self.containers = FakeContainers(containers)
        self.closed = False

    def ping(self) -> bool:
        return True

    def close(self) -> None:
        self.closed = True


def _missing_container() -> Exception:
    return runtime_monitor.NotFound("No such container")


def test_container_collection_is_managed_only_and_isolates_stat_failures(monkeypatch):
    managed = FakeContainer(
        "managed",
        labels={
            "deepaudit.managed": "true",
            "deepaudit.task_id": "task-1",
            "deepaudit.run_id": "run-1",
        },
        stats_sequence=[
            {
                "cpu_stats": {
                    "cpu_usage": {"total_usage": 100_000},
                    "system_cpu_usage": 1_000_000,
                    "online_cpus": 2,
                },
                "memory_stats": {
                    "usage": 2048,
                    "limit": 10000,
                    "stats": {"inactive_file": 512},
                },
            },
            {
                "cpu_stats": {
                    "cpu_usage": {"total_usage": 200_000},
                    "system_cpu_usage": 1_200_000,
                    "online_cpus": 2,
                },
                "memory_stats": {
                    "usage": 2048,
                    "limit": 10000,
                    "stats": {"inactive_file": 512},
                },
            },
        ],
    )
    broken = FakeContainer(
        "broken",
        labels={"deepaudit.managed": "true"},
        stats_error=RuntimeError("stats unavailable"),
    )
    unmanaged = FakeContainer(
        "unmanaged",
        labels={"deepaudit.managed": "false"},
    )
    service = FakeContainer(
        "service",
        labels={
            "deepaudit.managed": "true",
            "deepaudit.service": "redis",
        },
    )
    client = FakeDockerClient([managed, broken, unmanaged, service])
    monkeypatch.setattr(runtime_monitor.docker, "from_env", lambda: client)
    checked_at = datetime(2026, 5, 10, 12, 0, tzinfo=UTC)

    result = runtime_monitor._collect_containers_sync(checked_at)

    assert result["available"] is True
    assert result["error"] is None
    assert result["running_containers"] == 2
    assert result["stopped_containers"] == 0
    assert [item["id"] for item in result["containers"]] == ["managed", "broken"]
    assert client.containers.list_calls == [
        {
            "all": True,
            "filters": {"label": "deepaudit.managed=true"},
        }
    ]
    assert managed.calls == []
    first = result["containers"][0]
    assert first["cpu_percent"] == 100.0
    assert first["memory_usage_bytes"] == 1536
    assert first["memory_limit_bytes"] == 10000
    assert first["memory_percent"] == 15.36
    assert first["uptime_seconds"] == 7199
    assert first["kind"] == "sandbox"
    assert first["task_id"] == "task-1"
    assert first["run_id"] == "run-1"
    assert result["containers"][1]["metrics_error"] == "stats unavailable"
    assert managed.stats_calls == [
        {"stream": False, "one_shot": True},
        {"stream": False, "one_shot": True},
    ]
    assert broken.stats_calls == [{"stream": False, "one_shot": True}]
    assert client.closed is True


def test_service_collection_is_deepaudit_only_and_reports_health(monkeypatch):
    healthy_redis = FakeContainer(
        "redis-service",
        labels={
            "deepaudit.managed": "true",
            "deepaudit.service": "redis",
        },
        image="redis:7-alpine",
        health_status="healthy",
    )
    unhealthy_postgres = FakeContainer(
        "postgres-service",
        labels={
            "deepaudit.managed": "true",
            "deepaudit.service": "postgresql",
        },
        image="postgres:15-alpine",
        health_status="unhealthy",
    )
    stopped_worker = FakeContainer(
        "worker-service",
        labels={
            "deepaudit.managed": "true",
            "deepaudit.service": "worker",
        },
        status="exited",
    )
    sandbox = FakeContainer(
        "sandbox",
        labels={"deepaudit.managed": "true"},
    )
    unmanaged = FakeContainer(
        "unmanaged",
        labels={"deepaudit.managed": "false", "deepaudit.service": "other"},
    )
    client = FakeDockerClient(
        [healthy_redis, unhealthy_postgres, stopped_worker, sandbox, unmanaged]
    )
    monkeypatch.setattr(runtime_monitor.docker, "from_env", lambda: client)

    result = runtime_monitor._collect_service_containers_sync(
        datetime(2026, 5, 10, 12, 0, tzinfo=UTC)
    )

    assert result["available"] is True
    assert result["error"] is None
    assert result["running_services"] == 2
    assert result["stopped_services"] == 1
    assert [item["service"] for item in result["services"]] == [
        "postgresql",
        "redis",
        "worker",
    ]
    services = {item["service"]: item for item in result["services"]}
    assert all(item["kind"] == "service" for item in result["services"])
    assert services["postgresql"]["health_status"] == "unhealthy"
    assert services["postgresql"]["can_restart"] is True
    assert services["redis"]["health_status"] == "healthy"
    assert services["worker"]["health_status"] is None
    assert services["worker"]["can_start"] is True
    assert services["worker"]["can_restart"] is False
    assert client.containers.list_calls == [
        {
            "all": True,
            "filters": {"label": "deepaudit.managed=true"},
        }
    ]
    assert client.closed is True


def test_container_collection_degrades_when_docker_is_unavailable(monkeypatch):
    def fail():
        raise runtime_monitor.DockerException("daemon unavailable")

    monkeypatch.setattr(runtime_monitor.docker, "from_env", fail)

    result = runtime_monitor._collect_containers_sync(datetime.now(UTC))

    assert result == {
        "available": False,
        "error": "daemon unavailable",
        "containers": [],
        "running_containers": 0,
        "stopped_containers": 0,
    }


def test_service_collection_degrades_when_docker_is_unavailable(monkeypatch):
    monkeypatch.setattr(
        runtime_monitor.docker,
        "from_env",
        lambda: (_ for _ in ()).throw(runtime_monitor.DockerException("daemon unavailable")),
    )

    result = runtime_monitor._collect_service_containers_sync(datetime.now(UTC))

    assert result == {
        "available": False,
        "error": "daemon unavailable",
        "services": [],
        "running_services": 0,
        "stopped_services": 0,
    }


async def test_sandbox_container_metadata_includes_task_project_and_creator(
    rbac_sessions,
):
    async with rbac_sessions() as db:
        db.add(
            User(
                id="dispatcher",
                username="liukun",
                email="liukun@example.org",
                full_name="Liu Kun",
                hashed_password="unused",
            )
        )
        db.add(
            Project(
                id="project-1",
                name="Payment Service",
                owner_id="owner",
                source_type="repository",
                is_active=True,
            )
        )
        db.add(
            AgentTask(
                id="task-1",
                project_id="project-1",
                name="Payment audit",
                status=AgentTaskStatus.RUNNING,
                engine_version="v2",
                engine_mode=EngineMode.STANDARD,
                created_by="dispatcher",
            )
        )
        await db.commit()

        containers = [
            {
                "id": "managed-1",
                "task_id": "task-1",
                "run_id": "run-1",
            },
            {
                "id": "managed-2",
                "task_id": "missing-task",
                "run_id": "run-2",
            },
            {
                "id": "managed-3",
                "task_id": None,
                "run_id": None,
            },
        ]
        enriched = await runtime_monitor.enrich_sandbox_container_metadata(
            db,
            containers,
        )

    by_id = {container["id"]: container for container in enriched}
    assert by_id["managed-1"]["task_name"] == "Payment audit"
    assert by_id["managed-1"]["project_id"] == "project-1"
    assert by_id["managed-1"]["project_name"] == "Payment Service"
    assert by_id["managed-1"]["created_by"] == "dispatcher"
    assert by_id["managed-1"]["created_by_name"] == "Liu Kun"
    assert by_id["managed-2"] == {
        **containers[1],
        "task_name": None,
        "project_id": None,
        "project_name": None,
        "created_by": None,
        "created_by_name": None,
    }
    assert by_id["managed-3"]["task_name"] is None
    assert by_id["managed-3"]["project_name"] is None
    assert by_id["managed-3"]["created_by_name"] is None


class FakeProcess:
    def __init__(self, *, created_at: float):
        self.created_at = created_at
        self.cpu_samples: list[float | None] = []

    def cpu_percent(self, interval: float | None = None) -> float:
        self.cpu_samples.append(interval)
        return 1.239

    def memory_info(self) -> SimpleNamespace:
        return SimpleNamespace(rss=512_000)

    def num_threads(self) -> int:
        return 18

    def create_time(self) -> float:
        return self.created_at


def test_collects_system_and_engine_resource_metrics(monkeypatch):
    checked_at = datetime(2026, 5, 10, 12, 0, tzinfo=UTC)
    process = FakeProcess(created_at=checked_at.timestamp() - 3600)
    monkeypatch.setattr(runtime_monitor.psutil, "Process", lambda pid: process)
    monkeypatch.setattr(runtime_monitor.psutil, "cpu_count", lambda logical=True: 8)
    monkeypatch.setattr(
        runtime_monitor.psutil,
        "cpu_percent",
        lambda interval=None: 36.456,
    )
    monkeypatch.setattr(
        runtime_monitor.psutil,
        "virtual_memory",
        lambda: SimpleNamespace(
            total=32_000,
            used=18_000,
            available=20_000,
            percent=37.5,
        ),
    )
    monkeypatch.setattr(
        runtime_monitor.psutil,
        "disk_usage",
        lambda path: SimpleNamespace(total=100_000, used=64_000),
    )
    monkeypatch.setattr(
        runtime_monitor.psutil,
        "getloadavg",
        lambda: (1.234, 0.987, 0.876),
    )

    result = runtime_monitor._collect_resources_sync(checked_at)

    assert result["available"] is True
    assert result["error"] is None
    assert result["platform"]
    assert isinstance(result["is_container"], bool)
    assert result["cpu_percent"] == 36.46
    assert result["cpu_count"] == 8
    assert result["memory_used_bytes"] == 12_000
    assert result["memory_total_bytes"] == 32_000
    assert result["memory_percent"] == 37.5
    assert result["disk_used_bytes"] == 64_000
    assert result["disk_total_bytes"] == 100_000
    assert result["disk_percent"] == 64.0
    assert result["disk_path"] == runtime_monitor.os.getcwd()
    assert result["load_average"] == [1.23, 0.99, 0.88]
    assert result["backend_process"] == {
        "pid": runtime_monitor.os.getpid(),
        "cpu_percent": 1.24,
        "memory_usage_bytes": 512_000,
        "threads": 18,
        "uptime_seconds": 3600,
    }
    assert process.cpu_samples == [None, None]


def test_resource_collection_degrades_when_one_metric_fails(monkeypatch):
    def memory_unavailable():
        raise OSError("memory probe failed")

    monkeypatch.setattr(
        runtime_monitor.psutil,
        "Process",
        lambda pid: (_ for _ in ()).throw(OSError("process probe failed")),
    )
    monkeypatch.setattr(
        runtime_monitor.psutil,
        "cpu_count",
        lambda logical=True: 4,
    )
    monkeypatch.setattr(
        runtime_monitor.psutil,
        "cpu_percent",
        lambda interval=None: 10.0,
    )
    monkeypatch.setattr(
        runtime_monitor.psutil,
        "virtual_memory",
        memory_unavailable,
    )
    monkeypatch.setattr(
        runtime_monitor.psutil,
        "disk_usage",
        lambda path: SimpleNamespace(total=1000, used=250),
    )
    monkeypatch.setattr(runtime_monitor.psutil, "getloadavg", lambda: (0.5, 0.4, 0.3))

    result = runtime_monitor._collect_resources_sync()

    assert result["available"] is True
    assert result["cpu_percent"] == 10.0
    assert result["memory_percent"] is None
    assert result["disk_percent"] == 25.0
    assert result["backend_process"]["cpu_percent"] is None
    assert result["backend_process"]["memory_usage_bytes"] is None
    assert "process: process probe failed" in result["error"]
    assert "memory: memory probe failed" in result["error"]


async def test_admin_runtime_overview_degrades_but_remains_readable(
    rbac_client,
    monkeypatch,
):
    monkeypatch.setattr(
        runtime_monitor,
        "collect_sandbox_containers",
        AsyncMock(
            side_effect=lambda _now: {
                "available": False,
                "error": "Cannot connect to Docker daemon",
                "containers": [],
                "running_containers": 0,
                "stopped_containers": 0,
            }
        ),
    )
    monkeypatch.setattr(
        runtime_monitor,
        "collect_service_containers",
        AsyncMock(
            side_effect=lambda _now: {
                "available": False,
                "error": "Cannot connect to Docker daemon",
                "services": [],
                "running_services": 0,
                "stopped_services": 0,
            }
        ),
    )
    zero_performance = {
        "window_hours": 24,
        "total_tasks": 0,
        "completed_tasks": 0,
        "failed_tasks": 0,
        "cancelled_tasks": 0,
        "success_rate": 0.0,
        "failure_rate": 0.0,
        "tokens_used": 0,
        "tokens_completion": 0,
        "tokens_per_minute": 0.0,
        "output_tokens_per_minute": 0.0,
        "estimated_cost_usd": 0.0,
        "estimated_cost_cny": 0.0,
        "usd_to_cny_rate": 7.2,
        "costed_tasks": 0,
        "active_duration_ms_total": 0,
        "avg_active_duration_ms": None,
        "duration_sample_count": 0,
        "tool_calls_total": 0,
        "avg_tool_duration_ms": None,
        "tool_latency_samples": 0,
    }
    collect_database_runtime = AsyncMock(
        return_value={
            "performance_windows": {
                "24h": {
                    "performance": zero_performance,
                    "performance_trend": [],
                },
                "7d": {
                    "performance": {
                        **zero_performance,
                        "window_hours": 168,
                    },
                    "performance_trend": [],
                },
            },
            "active_task_count": 0,
            "queued_task_count": 0,
            "active_tasks": [],
        }
    )
    monkeypatch.setattr(
        runtime_monitor,
        "_collect_database_runtime",
        collect_database_runtime,
    )
    monkeypatch.setattr(
        runtime_monitor,
        "collect_runtime_resources",
        AsyncMock(
            return_value={
                "available": False,
                "error": "resource probe failed",
                "platform": "Linux",
                "is_container": True,
                "cpu_percent": None,
                "cpu_count": None,
                "memory_used_bytes": None,
                "memory_total_bytes": None,
                "memory_percent": None,
                "disk_path": "/",
                "disk_used_bytes": None,
                "disk_total_bytes": None,
                "disk_percent": None,
                "load_average": None,
                "backend_process": {
                    "pid": runtime_monitor.os.getpid(),
                    "cpu_percent": None,
                    "memory_usage_bytes": None,
                    "threads": None,
                    "uptime_seconds": None,
                },
            }
        ),
    )

    response = await rbac_client.get("/admin/runtime")

    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["docker"]["available"] is False
    assert payload["docker"]["error"] == "Cannot connect to Docker daemon"
    assert payload["docker"]["running_services"] == 0
    assert payload["docker"]["stopped_services"] == 0
    assert payload["docker"]["unhealthy_services"] == 0
    assert payload["containers"] == []
    assert payload["services"] == []
    assert payload["resources"]["available"] is False
    assert payload["resources"]["error"] == "resource probe failed"
    assert payload["resources"]["platform"] == "Linux"
    assert payload["resources"]["is_container"] is True
    assert payload["resources"]["cpu_percent"] is None
    assert payload["performance_windows"]["24h"]["performance"]["window_hours"] == 24
    assert payload["performance_windows"]["7d"]["performance"]["window_hours"] == 168
    assert collect_database_runtime.await_count == 1


async def test_runtime_snapshot_enriches_sandbox_ownership(
    rbac_sessions,
    monkeypatch,
):
    async with rbac_sessions() as db:
        db.add(
            User(
                id="dispatcher",
                username="liukun",
                email="liukun@example.org",
                full_name="Liu Kun",
                hashed_password="unused",
            )
        )
        db.add(
            Project(
                id="project-1",
                name="Payment Service",
                owner_id="owner",
                source_type="repository",
                is_active=True,
            )
        )
        db.add(
            AgentTask(
                id="task-1",
                project_id="project-1",
                name="Payment audit",
                status=AgentTaskStatus.RUNNING,
                engine_version="v2",
                engine_mode=EngineMode.STANDARD,
                created_by="dispatcher",
            )
        )
        await db.commit()

        def sandbox_result(checked_at):
            container = FakeContainer(
                "managed",
                labels={
                    "deepaudit.managed": "true",
                    "deepaudit.task_id": "task-1",
                    "deepaudit.run_id": "run-1",
                },
                status="exited",
            )
            return {
                "available": True,
                "error": None,
                "containers": [
                    runtime_monitor._serialize_container(
                        container,
                        checked_at,
                        include_stats=False,
                        managed_kind="sandbox",
                    )
                ],
                "running_containers": 0,
                "stopped_containers": 1,
            }

        monkeypatch.setattr(
            runtime_monitor,
            "collect_sandbox_containers",
            AsyncMock(side_effect=sandbox_result),
        )
        monkeypatch.setattr(
            runtime_monitor,
            "collect_service_containers",
            AsyncMock(
                return_value={
                    "available": True,
                    "error": None,
                    "services": [],
                    "running_services": 0,
                    "stopped_services": 0,
                }
            ),
        )
        monkeypatch.setattr(
            runtime_monitor,
            "_collect_database_runtime",
            AsyncMock(
                return_value={
                    "performance_windows": {},
                    "active_task_count": 0,
                    "queued_task_count": 0,
                    "active_tasks": [],
                }
            ),
        )
        monkeypatch.setattr(
            runtime_monitor,
            "collect_runtime_resources",
            AsyncMock(return_value={}),
        )

        snapshot = await runtime_monitor.collect_runtime_snapshot(db)

    container = snapshot["containers"][0]
    assert container["task_id"] == "task-1"
    assert container["task_name"] == "Payment audit"
    assert container["project_id"] == "project-1"
    assert container["project_name"] == "Payment Service"
    assert container["created_by"] == "dispatcher"
    assert container["created_by_name"] == "Liu Kun"


async def test_runtime_endpoints_require_an_administrator(rbac_client):
    headers = _auth("member")

    overview = await rbac_client.get("/admin/runtime", headers=headers)
    control = await rbac_client.post(
        "/admin/runtime/containers/example/stop",
        headers=headers,
    )

    assert overview.status_code == 403
    assert control.status_code == 403


@pytest.mark.parametrize(
    ("action", "initial_status", "expected_status"),
    [
        ("start", "exited", "running"),
        ("stop", "running", "exited"),
        ("restart", "running", "running"),
    ],
)
async def test_admin_can_start_and_stop_managed_sandbox(
    action,
    initial_status,
    expected_status,
    rbac_client,
    rbac_sessions,
    monkeypatch,
):
    async with rbac_sessions() as db:
        db.add(
            User(
                id="dispatcher",
                username="liukun",
                email="liukun@example.org",
                full_name="Liu Kun",
                hashed_password="unused",
            )
        )
        db.add(
            Project(
                id="project-1",
                name="Payment Service",
                owner_id="owner",
                source_type="repository",
                is_active=True,
            )
        )
        db.add(
            AgentTask(
                id="task-1",
                project_id="project-1",
                name="Payment audit",
                status=AgentTaskStatus.RUNNING,
                engine_version="v2",
                engine_mode=EngineMode.STANDARD,
                created_by="dispatcher",
            )
        )
        await db.commit()

    container = FakeContainer(
        "managed",
        labels={
            "deepaudit.managed": "true",
            "deepaudit.task_id": "task-1",
            "deepaudit.run_id": "run-1",
        },
        status=initial_status,
    )
    client = FakeDockerClient([container])
    monkeypatch.setattr(runtime_monitor.docker, "from_env", lambda: client)

    response = await rbac_client.post(f"/admin/runtime/containers/{container.id}/{action}")

    assert response.status_code == 200, response.text
    assert container.calls == [action, "reload"]
    payload = response.json()["container"]
    assert payload["kind"] == "sandbox"
    assert payload["status"] == expected_status
    assert payload["task_name"] == "Payment audit"
    assert payload["project_name"] == "Payment Service"
    assert payload["created_by"] == "dispatcher"
    assert payload["created_by_name"] == "Liu Kun"
    assert client.closed is True


async def test_admin_can_restart_managed_service_container(
    rbac_client,
    monkeypatch,
):
    container = FakeContainer(
        "redis-service",
        labels={
            "deepaudit.managed": "true",
            "deepaudit.service": "redis",
            "com.docker.compose.service": "redis",
        },
        image="redis:7-alpine",
        health_status="unhealthy",
    )
    client = FakeDockerClient([container])
    monkeypatch.setattr(runtime_monitor.docker, "from_env", lambda: client)

    response = await rbac_client.post(f"/admin/runtime/containers/{container.id}/restart")

    assert response.status_code == 200, response.text
    assert container.calls == ["restart", "reload"]
    payload = response.json()
    assert payload["message"] == "服务容器已重启"
    assert payload["container"]["kind"] == "service"
    assert payload["container"]["service"] == "redis"
    assert payload["container"]["status"] == "running"
    assert client.closed is True


async def test_container_control_rejects_unmanaged_container_without_touching_it(
    rbac_client,
    monkeypatch,
):
    container = FakeContainer(
        "unmanaged",
        labels={"deepaudit.managed": "false"},
    )
    client = FakeDockerClient([container])
    monkeypatch.setattr(runtime_monitor.docker, "from_env", lambda: client)

    response = await rbac_client.post(f"/admin/runtime/containers/{container.id}/stop")

    assert response.status_code == 403
    assert container.calls == []
    assert client.closed is True


async def test_container_control_rejects_unmanaged_service_without_touching_it(
    rbac_client,
    monkeypatch,
):
    container = FakeContainer(
        "unmanaged-service",
        labels={
            "deepaudit.managed": "false",
            "deepaudit.service": "redis",
        },
    )
    client = FakeDockerClient([container])
    monkeypatch.setattr(runtime_monitor.docker, "from_env", lambda: client)

    response = await rbac_client.post(f"/admin/runtime/containers/{container.id}/restart")

    assert response.status_code == 403
    assert container.calls == []
    assert client.closed is True


async def test_container_control_maps_expected_failures(
    rbac_client,
    monkeypatch,
):
    monkeypatch.setattr(
        runtime_monitor.docker,
        "from_env",
        lambda: (_ for _ in ()).throw(runtime_monitor.DockerException("daemon down")),
    )
    unavailable = await rbac_client.post("/admin/runtime/containers/example/start")
    assert unavailable.status_code == 503

    missing_client = FakeDockerClient([])
    monkeypatch.setattr(runtime_monitor.docker, "from_env", lambda: missing_client)
    missing = await rbac_client.post("/admin/runtime/containers/missing/start")
    assert missing.status_code == 404

    failing = FakeContainer(
        "failing",
        labels={"deepaudit.managed": "true"},
        status="running",
    )
    failing.stop = lambda: (_ for _ in ()).throw(
        runtime_monitor.DockerException("operation failed")
    )
    failing_client = FakeDockerClient([failing])
    monkeypatch.setattr(runtime_monitor.docker, "from_env", lambda: failing_client)
    failed = await rbac_client.post("/admin/runtime/containers/failing/stop")
    assert failed.status_code == 409


async def test_runtime_aggregates_recent_performance_and_active_tasks(rbac_sessions):
    now = datetime(2026, 5, 10, 12, 0, tzinfo=UTC)
    async with rbac_sessions() as db:
        db.add(
            Project(
                id="project-1",
                name="Payment Service",
                owner_id="owner",
                source_type="repository",
                is_active=True,
            )
        )
        db.add_all(
            [
                AgentTask(
                    id="completed",
                    project_id="project-1",
                    name="Completed audit",
                    status=AgentTaskStatus.COMPLETED,
                    engine_version="v2",
                    engine_mode=EngineMode.STANDARD,
                    tokens_used=1000,
                    tokens_completion=200,
                    tool_calls_count=3,
                    estimated_cost_usd=0.25,
                    audit_plan={"active_duration_ms": 120_000},
                    completed_at=(now - timedelta(hours=2)).replace(tzinfo=None),
                    updated_at=(now - timedelta(hours=2)).replace(tzinfo=None),
                    created_by="owner",
                ),
                AgentTask(
                    id="failed",
                    project_id="project-1",
                    name="Failed audit",
                    status=AgentTaskStatus.FAILED,
                    engine_version="v2",
                    engine_mode=EngineMode.DEEP_JOERN,
                    tokens_used=500,
                    tokens_completion=100,
                    tool_calls_count=1,
                    estimated_cost_usd=0.05,
                    audit_plan={},
                    completed_at=(now - timedelta(hours=5)).replace(tzinfo=None),
                    updated_at=(now - timedelta(hours=5)).replace(tzinfo=None),
                    created_by="owner",
                ),
                AgentTask(
                    id="cancelled",
                    project_id="project-1",
                    name="Cancelled audit",
                    status=AgentTaskStatus.CANCELLED,
                    engine_version="v2",
                    engine_mode=EngineMode.DEEP_CODEQL,
                    tokens_used=100,
                    tokens_completion=20,
                    tool_calls_count=0,
                    estimated_cost_usd=0.01,
                    audit_plan={"active_duration_ms": 0},
                    completed_at=(now - timedelta(hours=20)).replace(tzinfo=None),
                    updated_at=(now - timedelta(hours=20)).replace(tzinfo=None),
                    created_by="owner",
                ),
                AgentTask(
                    id="too-old",
                    project_id="project-1",
                    status=AgentTaskStatus.COMPLETED,
                    engine_version="v2",
                    tokens_used=9000,
                    estimated_cost_usd=9.0,
                    completed_at=(now - timedelta(hours=25)).replace(tzinfo=None),
                    updated_at=(now - timedelta(hours=25)).replace(tzinfo=None),
                    created_by="owner",
                ),
                AgentTask(
                    id="legacy",
                    project_id="project-1",
                    status=AgentTaskStatus.COMPLETED,
                    engine_version="v1",
                    tokens_used=8000,
                    completed_at=(now - timedelta(hours=1)).replace(tzinfo=None),
                    updated_at=(now - timedelta(hours=1)).replace(tzinfo=None),
                    created_by="owner",
                ),
                AgentTask(
                    id="running",
                    project_id="project-1",
                    name="Live audit",
                    status=AgentTaskStatus.RUNNING,
                    engine_version="v2",
                    engine_mode=EngineMode.STANDARD,
                    current_phase=AgentTaskPhase.ANALYSIS,
                    total_files=10,
                    analyzed_files=5,
                    tokens_used=200,
                    tool_calls_count=2,
                    audit_plan={
                        "active_duration_ms": 30_000,
                        "run_started_at": (now - timedelta(seconds=30)).isoformat(),
                    },
                    started_at=(now - timedelta(seconds=60)).replace(tzinfo=None),
                    updated_at=now.replace(tzinfo=None),
                    created_by="owner",
                ),
                AgentTask(
                    id="queued",
                    project_id="project-1",
                    name="Queued audit",
                    status=AgentTaskStatus.PENDING,
                    engine_version="v2",
                    tokens_used=0,
                    tool_calls_count=0,
                    started_at=None,
                    updated_at=(now - timedelta(minutes=3)).replace(tzinfo=None),
                    created_by="owner",
                ),
                AgentTreeNode(
                    id="node-failed",
                    task_id="failed",
                    agent_id="orchestrator",
                    agent_name="Orchestrator",
                    agent_type="orchestrator",
                    duration_ms=60_000,
                ),
                AgentEvent(
                    id="event-1",
                    task_id="completed",
                    event_type="tool_call",
                    tool_duration_ms=100,
                ),
                AgentEvent(
                    id="event-2",
                    task_id="failed",
                    event_type="tool_call",
                    tool_duration_ms=300,
                ),
                AgentEvent(
                    id="event-running",
                    task_id="running",
                    event_type="tool_call",
                    tool_duration_ms=999,
                ),
            ]
        )
        await db.commit()

        runtime = await runtime_monitor._collect_database_runtime(db, now)
        performance_windows = runtime["performance_windows"]

    twenty_four_hour_window = performance_windows["24h"]
    seven_day_window = performance_windows["7d"]
    performance = twenty_four_hour_window["performance"]
    assert performance == {
        "window_hours": 24,
        "total_tasks": 3,
        "completed_tasks": 1,
        "failed_tasks": 1,
        "cancelled_tasks": 1,
        "success_rate": 33.33,
        "failure_rate": 33.33,
        "tokens_used": 1600,
        "tokens_completion": 320,
        "tokens_per_minute": 533.33,
        "output_tokens_per_minute": 106.67,
        "estimated_cost_usd": 0.31,
        "estimated_cost_cny": 2.232,
        "usd_to_cny_rate": 7.2,
        "costed_tasks": 3,
        "active_duration_ms_total": 180_000,
        "avg_active_duration_ms": 60_000,
        "duration_sample_count": 3,
        "tool_calls_total": 4,
        "avg_tool_duration_ms": 200.0,
        "tool_latency_samples": 2,
    }
    twenty_four_hour_trend = twenty_four_hour_window["performance_trend"]
    assert len(twenty_four_hour_trend) == 24
    assert sum(bucket["tokens_used"] for bucket in twenty_four_hour_trend) == 1600
    assert sum(bucket["completed_tasks"] for bucket in twenty_four_hour_trend) == 1
    assert runtime["active_task_count"] == 1
    assert runtime["queued_task_count"] == 1
    tasks = {task["id"]: task for task in runtime["active_tasks"]}
    assert set(tasks) == {"running", "queued"}
    assert tasks["running"]["active_duration_ms"] == 60_000
    assert tasks["running"]["progress_percentage"] == 55.0
    assert tasks["running"]["project_name"] == "Payment Service"

    seven_day_performance = seven_day_window["performance"]
    assert seven_day_performance["window_hours"] == 168
    assert seven_day_performance["total_tasks"] == 4
    assert seven_day_performance["completed_tasks"] == 2
    assert seven_day_performance["failed_tasks"] == 1
    assert seven_day_performance["cancelled_tasks"] == 1
    assert seven_day_performance["tokens_used"] == 10_600
    assert seven_day_performance["tokens_completion"] == 320
    assert seven_day_performance["estimated_cost_usd"] == 9.31
    assert seven_day_performance["estimated_cost_cny"] == 67.032
    assert seven_day_performance["costed_tasks"] == 4
    assert seven_day_performance["duration_sample_count"] == 3
    assert seven_day_performance["tool_latency_samples"] == 2
    seven_day_trend = seven_day_window["performance_trend"]
    assert len(seven_day_trend) == 28
    assert seven_day_trend[0]["bucket_start"] == (now - timedelta(days=7) + timedelta(hours=6))
    assert seven_day_trend[-1]["bucket_start"] == now
    assert sum(bucket["tokens_used"] for bucket in seven_day_trend) == 10_600
