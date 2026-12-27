"""Administrator runtime monitoring and managed container controls."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import deps
from app.db.session import get_db
from app.services.runtime_monitor import (
    RuntimeControlError,
    collect_runtime_snapshot,
    control_managed_container,
    enrich_sandbox_container_metadata,
)
from app.services.task_queue import collect_queue_overview

router = APIRouter(dependencies=[Depends(deps.get_current_admin)])


class EngineStatusResponse(BaseModel):
    status: Literal["active", "idle"]
    version: str
    worker_instance: str
    worker_pid: int
    supported_modes: list[str]


class DockerStatusResponse(BaseModel):
    available: bool
    error: str | None = None
    running_containers: int = 0
    stopped_containers: int = 0
    running_services: int = 0
    stopped_services: int = 0
    unhealthy_services: int = 0


class ManagedContainerResponse(BaseModel):
    id: str
    name: str
    kind: Literal["service", "sandbox"]
    service: str | None = None
    status: str
    health_status: str | None = None
    image: str
    task_id: str | None = None
    task_name: str | None = None
    project_id: str | None = None
    project_name: str | None = None
    created_by: str | None = None
    created_by_name: str | None = None
    run_id: str | None = None
    created_at: datetime | None = None
    started_at: datetime | None = None
    uptime_seconds: int | None = None
    cpu_percent: float | None = None
    memory_usage_bytes: int | None = None
    memory_limit_bytes: int | None = None
    memory_percent: float | None = None
    restart_count: int = 0
    exit_code: int | None = None
    metrics_error: str | None = None
    can_start: bool
    can_stop: bool
    can_restart: bool


class BackendProcessResourcesResponse(BaseModel):
    pid: int
    cpu_percent: float | None = None
    memory_usage_bytes: int | None = None
    threads: int | None = None
    uptime_seconds: int | None = None


class RuntimeResourcesResponse(BaseModel):
    available: bool
    error: str | None = None
    platform: str | None = None
    is_container: bool = False
    cpu_percent: float | None = None
    cpu_count: int | None = None
    memory_used_bytes: int | None = None
    memory_total_bytes: int | None = None
    memory_percent: float | None = None
    disk_path: str = "/"
    disk_used_bytes: int | None = None
    disk_total_bytes: int | None = None
    disk_percent: float | None = None
    load_average: list[float] | None = None
    backend_process: BackendProcessResourcesResponse


class PerformanceSummaryResponse(BaseModel):
    window_hours: int
    total_tasks: int
    completed_tasks: int
    failed_tasks: int
    cancelled_tasks: int
    success_rate: float
    failure_rate: float
    tokens_used: int
    tokens_completion: int
    tokens_per_minute: float
    output_tokens_per_minute: float
    estimated_cost_usd: float
    estimated_cost_cny: float
    usd_to_cny_rate: float
    costed_tasks: int = 0
    active_duration_ms_total: int
    avg_active_duration_ms: int | None = None
    duration_sample_count: int = 0
    tool_calls_total: int
    avg_tool_duration_ms: float | None = None
    tool_latency_samples: int = 0


class PerformanceBucketResponse(BaseModel):
    bucket_start: datetime
    tokens_used: int
    tool_calls: int
    completed_tasks: int
    failed_tasks: int
    cancelled_tasks: int
    avg_active_duration_ms: int | None = None


class RuntimePerformanceWindowResponse(BaseModel):
    performance: PerformanceSummaryResponse
    performance_trend: list[PerformanceBucketResponse]


class ActiveTaskResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str | None = None
    project_id: str
    project_name: str | None = None
    status: str
    current_phase: str | None = None
    progress_percentage: float
    engine_mode: str
    tokens_used: int
    tool_calls_count: int
    active_duration_ms: int | None = None
    started_at: datetime | None = None
    updated_at: datetime | None = None


class QueueLeaseOwnerResponse(BaseModel):
    worker_id: str
    running_jobs: int


class QueueRunningJobResponse(BaseModel):
    id: str
    kind: str
    task_id: str
    lease_owner: str | None = None
    lease_expires_at: datetime | None = None
    attempts: int = 0
    priority: int = 0


class QueueOverviewResponse(BaseModel):
    checked_at: datetime
    counts: dict[str, int]
    by_kind: dict[str, dict[str, int]]
    oldest_queued_at: datetime | None = None
    oldest_queued_age_seconds: float | None = None
    lease_owners: list[QueueLeaseOwnerResponse]
    running_jobs: list[QueueRunningJobResponse]
    running_jobs_total: int = 0


class RuntimeSnapshotResponse(BaseModel):
    checked_at: datetime
    engine: EngineStatusResponse
    docker: DockerStatusResponse
    resources: RuntimeResourcesResponse
    containers: list[ManagedContainerResponse]
    services: list[ManagedContainerResponse]
    queue: QueueOverviewResponse
    performance_windows: dict[
        Literal["24h", "7d"],
        RuntimePerformanceWindowResponse,
    ]
    active_task_count: int
    queued_task_count: int
    active_tasks: list[ActiveTaskResponse]


class ContainerActionResponse(BaseModel):
    message: str
    container: ManagedContainerResponse


def _raise_control_error(exc: RuntimeControlError) -> None:
    raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


async def _enrich_container_response(
    db: AsyncSession,
    container: dict,
) -> dict:
    if container.get("kind") != "sandbox":
        return container
    return (await enrich_sandbox_container_metadata(db, [container]))[0]


@router.get("", response_model=RuntimeSnapshotResponse)
async def get_runtime_snapshot(
    db: AsyncSession = Depends(get_db),
) -> RuntimeSnapshotResponse:
    return RuntimeSnapshotResponse.model_validate(await collect_runtime_snapshot(db))


@router.get("/queue", response_model=QueueOverviewResponse)
async def get_queue_overview(
    db: AsyncSession = Depends(get_db),
) -> QueueOverviewResponse:
    return QueueOverviewResponse.model_validate(await collect_queue_overview(db))


@router.post(
    "/containers/{container_id}/start",
    response_model=ContainerActionResponse,
)
async def start_runtime_container(
    container_id: str,
    db: AsyncSession = Depends(get_db),
) -> ContainerActionResponse:
    try:
        container = await control_managed_container(container_id, "start")
    except RuntimeControlError as exc:
        _raise_control_error(exc)
    container = await _enrich_container_response(db, container)
    return ContainerActionResponse(
        message=_action_message(container, "start"),
        container=container,
    )


@router.post(
    "/containers/{container_id}/stop",
    response_model=ContainerActionResponse,
)
async def stop_runtime_container(
    container_id: str,
    db: AsyncSession = Depends(get_db),
) -> ContainerActionResponse:
    try:
        container = await control_managed_container(container_id, "stop")
    except RuntimeControlError as exc:
        _raise_control_error(exc)
    container = await _enrich_container_response(db, container)
    return ContainerActionResponse(
        message=_action_message(container, "stop"),
        container=container,
    )


@router.post(
    "/containers/{container_id}/restart",
    response_model=ContainerActionResponse,
)
async def restart_runtime_container(
    container_id: str,
    db: AsyncSession = Depends(get_db),
) -> ContainerActionResponse:
    try:
        container = await control_managed_container(container_id, "restart")
    except RuntimeControlError as exc:
        _raise_control_error(exc)
    container = await _enrich_container_response(db, container)
    return ContainerActionResponse(
        message=_action_message(container, "restart"),
        container=container,
    )


def _action_message(container: dict, action: str) -> str:
    subject = "服务容器" if container.get("kind") == "service" else "沙箱容器"
    verb = {"start": "已启动", "stop": "已停止", "restart": "已重启"}[action]
    return f"{subject}{verb}"
