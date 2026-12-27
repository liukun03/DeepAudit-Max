"""Durable task queue, worker execution, realtime broker and queue-mode endpoint tests."""

from __future__ import annotations

import asyncio
import json
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import func, select, update

import app.services.task_queue as task_queue_module
import app.worker as worker_module
from app.api import deps
from app.api.v1.endpoints import agent_tasks, projects, scan
from app.core.encryption import encrypt_sensitive_data
from app.core.security import create_access_token
from app.db.session import get_db
from app.models.agent_task import AgentEvent, AgentTask, AgentTaskStatus
from app.models.analysis import InstantAnalysis
from app.models.llm_config import LLMConfigProfile
from app.models.project import Project
from app.models.system_setting import SystemSetting
from app.models.task_job import TaskJob, TaskJobKind, TaskJobPriority, TaskJobStatus
from app.models.user import User
from app.services import task_execution
from app.services.audit_engine.persistence import runtime_event_to_sse_dict
from app.services.instant_analysis import INTERRUPTED_ANALYSIS_ERROR, instant_resource_key
from app.services.llm.factory import LLMFactory
from app.services.llm.service import LLMService
from app.services.llm.types import LLMConfig, LLMProvider
from app.services.realtime import MemoryBroker, TaskEventPublisher, get_broker, reset_broker
from app.services.sandbox_cleanup import active_sandbox_task_ids, cleanup_orphaned_sandboxes
from app.services.task_queue import (
    cancel_queued_jobs,
    claim_next_job,
    collect_queue_overview,
    enqueue_job,
    finish_job,
    has_active_job,
    recover_expired_jobs,
    renew_lease,
)


@pytest.fixture(autouse=True)
def reset_broker_fixture():
    reset_broker()
    yield
    reset_broker()


async def _owner_project(sessions) -> tuple[User, Project]:
    async with sessions() as db:
        user = await db.get(User, "owner")
        assert user is not None
        project = await db.get(Project, "queue-project")
        if project is None:
            project = Project(
                id="queue-project", name="Queue Project", source_type="zip", owner_id=user.id
            )
            db.add(project)
            await db.commit()
        return user, project


async def test_enqueue_claim_lease_finish_and_double_claim_fencing(rbac_sessions):
    async with rbac_sessions() as db:
        first = enqueue_job(db, kind=TaskJobKind.AGENT_AUDIT, task_id="task-1", payload={"a": 1})
        second = enqueue_job(db, kind=TaskJobKind.AGENT_AUDIT, task_id="task-2")
        now = datetime.now(UTC)
        first.created_at = now - timedelta(seconds=1)
        second.created_at = now
        await db.commit()
        assert first.status == TaskJobStatus.QUEUED
        assert await has_active_job(db, "task-1") is True

    claimed = await claim_next_job(rbac_sessions, "worker-a", lease_seconds=60)
    assert claimed is not None and claimed.task_id == "task-1"
    assert claimed.status == TaskJobStatus.RUNNING
    assert claimed.lease_owner == "worker-a"
    assert claimed.lease_expires_at is not None
    assert claimed.attempts == 1
    assert claimed.payload == {"a": 1}

    # A second worker cannot take the already-running job.
    other = await claim_next_job(rbac_sessions, "worker-b", lease_seconds=60)
    assert other is not None and other.task_id == "task-2"

    assert await renew_lease(rbac_sessions, claimed.id, "worker-a", lease_seconds=60) is True
    assert await renew_lease(rbac_sessions, claimed.id, "worker-b", lease_seconds=60) is False
    assert (
        await finish_job(rbac_sessions, claimed.id, "worker-b", status=TaskJobStatus.SUCCEEDED)
        is False
    )
    assert (
        await finish_job(rbac_sessions, claimed.id, "worker-a", status=TaskJobStatus.SUCCEEDED)
        is True
    )

    async with rbac_sessions() as db:
        row = await db.get(TaskJob, claimed.id)
        assert row.status == TaskJobStatus.SUCCEEDED
        assert row.finished_at is not None
        await cancel_queued_jobs(db, "task-2")
        await db.commit()
        second_row = await db.scalar(select(TaskJob).where(TaskJob.task_id == "task-2"))
        assert second_row.status == TaskJobStatus.RUNNING  # running jobs rely on control cancel


async def test_recover_expired_jobs_marks_agent_instant_and_file_scan_tasks(rbac_sessions):
    user, project = await _owner_project(rbac_sessions)
    now = datetime.now(UTC)
    expired = now - timedelta(minutes=5)
    async with rbac_sessions() as db:
        db.add(
            AgentTask(
                id="agent-expired",
                project_id=project.id,
                created_by=user.id,
                status=AgentTaskStatus.RUNNING,
                engine_version="v2",
            )
        )
        db.add(
            AgentTask(
                id="scan-expired",
                project_id=project.id,
                created_by=user.id,
                analysis_mode="file_scan",
                status=AgentTaskStatus.RUNNING,
                engine_version="v2",
            )
        )
        db.add(
            InstantAnalysis(
                id="instant-expired",
                user_id=user.id,
                language="python",
                status="analyzing",
            )
        )
        for kind, task_id in (
            (TaskJobKind.AGENT_AUDIT, "agent-expired"),
            (TaskJobKind.FILE_SCAN, "scan-expired"),
            (TaskJobKind.INSTANT_ANALYSIS, "instant-expired"),
        ):
            db.add(
                TaskJob(
                    id=f"job-{task_id}",
                    kind=kind,
                    task_id=task_id,
                    status=TaskJobStatus.RUNNING,
                    attempts=2,
                    lease_owner="dead-worker",
                    lease_expires_at=expired,
                )
            )
        await db.commit()

    assert await recover_expired_jobs(rbac_sessions, now=now) == 3

    async with rbac_sessions() as db:
        agent_task = await db.get(AgentTask, "agent-expired")
        assert agent_task.status == AgentTaskStatus.FAILED
        assert "断点续跑" in agent_task.error_message
        scan_task = await db.get(AgentTask, "scan-expired")
        assert scan_task.status == AgentTaskStatus.FAILED
        assert scan_task.error_message == "服务重启导致扫描中断，请重新扫描任务"
        instant = await db.get(InstantAnalysis, "instant-expired")
        assert instant.status == "failed"
        assert instant.error_message == INTERRUPTED_ANALYSIS_ERROR
        expected_errors = {
            "agent-expired": "服务重启导致任务中断，可点击断点续跑从最近检查点恢复",
            "scan-expired": "服务重启导致扫描中断，请重新扫描任务",
            "instant-expired": INTERRUPTED_ANALYSIS_ERROR,
        }
        for task_id, expected_error in expected_errors.items():
            job = await db.get(TaskJob, f"job-{task_id}")
            assert job.status == TaskJobStatus.FAILED
            assert job.last_error == expected_error


async def test_worker_run_once_success_and_failure(rbac_sessions, monkeypatch):
    async with rbac_sessions() as db:
        success = enqueue_job(db, kind=TaskJobKind.AGENT_AUDIT, task_id="ok-task")
        failure = enqueue_job(db, kind=TaskJobKind.AGENT_AUDIT, task_id="failed-task")
        await db.commit()

    async def fake_execute(job, session_factory, cancel_event):
        del session_factory, cancel_event
        if job.task_id == "failed-task":
            raise RuntimeError("boom")

    monkeypatch.setattr(worker_module, "execute_claimed_job", fake_execute)
    assert await worker_module.run_worker_once(rbac_sessions, worker_id="worker-1") is True
    assert await worker_module.run_worker_once(rbac_sessions, worker_id="worker-1") is True
    assert await worker_module.run_worker_once(rbac_sessions, worker_id="worker-1") is False

    async with rbac_sessions() as db:
        first = await db.get(TaskJob, success.id)
        second = await db.get(TaskJob, failure.id)
        assert first.status == TaskJobStatus.SUCCEEDED
        assert second.status == TaskJobStatus.FAILED
        assert "boom" in second.last_error


async def test_memory_broker_and_event_publisher():
    broker = MemoryBroker()
    received = []

    async def consume():
        async with broker.subscribe_events("task-x") as queue:
            received.append(await asyncio.wait_for(queue.get(), timeout=1.0))

    consumer = asyncio.create_task(consume())
    await asyncio.sleep(0.02)
    publisher = TaskEventPublisher(broker, "task-x")
    publisher.enqueue({"sequence": 3, "event_type": "progress", "message": "hi"})
    await publisher.close()
    await asyncio.wait_for(consumer, timeout=1.0)
    assert received[0]["sequence"] == 3

    async with broker.subscribe_control() as controls:
        await broker.publish_control("task-x", "cancel")
        message = await asyncio.wait_for(controls.get(), timeout=1.0)
        assert message == {"task_id": "task-x", "action": "cancel"}


@pytest.fixture
async def queue_api_env(rbac_sessions, monkeypatch):
    import app.core.config as core_config

    monkeypatch.setattr(core_config.settings, "TASK_EXECUTION_MODE", "queue")
    monkeypatch.setattr(core_config.settings, "REDIS_URL", None)
    reset_broker()

    user, project = await _owner_project(rbac_sessions)
    current = {"user": user}

    app = FastAPI()
    app.include_router(agent_tasks.router, prefix="/api/v1/agent-tasks")
    app.include_router(scan.router, prefix="/api/v1/scan")
    app.include_router(projects.router, prefix="/api/v1/projects")

    async def override_db():
        async with rbac_sessions() as db:
            yield db

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[deps.get_current_user] = lambda: current["user"]
    monkeypatch.setattr(agent_tasks, "async_session_factory", rbac_sessions)

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        yield {
            "client": client,
            "sessions": rbac_sessions,
            "user": user,
            "project": project,
            "set_user": lambda value: current.__setitem__("user", value),
        }


async def test_queue_mode_agent_create_start_cancel_and_resume(queue_api_env, monkeypatch):
    client = queue_api_env["client"]
    project = queue_api_env["project"]
    monkeypatch.setattr(agent_tasks, "_execute_agent_task", AsyncMock())

    created = await client.post("/api/v1/agent-tasks/", json={"project_id": project.id})
    assert created.status_code == 200, created.text
    task_id = created.json()["id"]

    async with queue_api_env["sessions"]() as db:
        jobs = (await db.scalars(select(TaskJob).where(TaskJob.task_id == task_id))).all()
        assert len(jobs) == 1
        assert jobs[0].kind == TaskJobKind.AGENT_AUDIT
        assert jobs[0].status == TaskJobStatus.QUEUED
        task = await db.get(AgentTask, task_id)
        assert task.status == AgentTaskStatus.PENDING
    agent_tasks._execute_agent_task.assert_not_called()

    # Starting while a queued job exists does not enqueue a duplicate.
    started = await client.post(f"/api/v1/agent-tasks/{task_id}/start")
    assert started.status_code == 200
    assert "运行" in started.json()["message"]
    async with queue_api_env["sessions"]() as db:
        count = await db.scalar(
            select(func.count()).select_from(TaskJob).where(TaskJob.task_id == task_id)
        )
        assert count == 1

    cancelled = await client.post(f"/api/v1/agent-tasks/{task_id}/cancel")
    assert cancelled.status_code == 200
    async with queue_api_env["sessions"]() as db:
        job = await db.scalar(select(TaskJob).where(TaskJob.task_id == task_id))
        assert job.status == TaskJobStatus.CANCELLED
        task = await db.get(AgentTask, task_id)
        assert task.status == AgentTaskStatus.CANCELLED

    async with queue_api_env["sessions"]() as db:
        failed = AgentTask(
            id=str(uuid4()),
            project_id=project.id,
            created_by=queue_api_env["user"].id,
            status=AgentTaskStatus.FAILED,
            engine_version="v2",
        )
        db.add(failed)
        await db.commit()

    resumed = await client.post(f"/api/v1/agent-tasks/{failed.id}/resume", json={})
    assert resumed.status_code == 200, resumed.text
    async with queue_api_env["sessions"]() as db:
        job = await db.scalar(select(TaskJob).where(TaskJob.task_id == failed.id))
        assert job.status == TaskJobStatus.QUEUED
        assert job.payload["resume"] is True
    agent_tasks._execute_agent_task.assert_not_called()


async def test_queue_mode_agent_start_creates_job(queue_api_env, monkeypatch):
    client = queue_api_env["client"]
    project = queue_api_env["project"]
    monkeypatch.setattr(agent_tasks, "_execute_agent_task", AsyncMock())
    async with queue_api_env["sessions"]() as db:
        pending = AgentTask(
            id=str(uuid4()),
            project_id=project.id,
            created_by=queue_api_env["user"].id,
            status=AgentTaskStatus.PENDING,
            engine_version="v2",
        )
        db.add(pending)
        await db.commit()
    response = await client.post(f"/api/v1/agent-tasks/{pending.id}/start")
    assert response.status_code == 200
    async with queue_api_env["sessions"]() as db:
        jobs = (await db.scalars(select(TaskJob).where(TaskJob.task_id == pending.id))).all()
        assert len(jobs) == 1 and jobs[0].status == TaskJobStatus.QUEUED


async def test_queue_mode_instant_analysis_persists_encrypted_payload_and_worker_runs(
    queue_api_env, monkeypatch
):
    client = queue_api_env["client"]

    async def fake_prepare(self, db_session, rule_set_id=None, prompt_template_id=None, **kwargs):
        del self, db_session, rule_set_id, prompt_template_id, kwargs

        async def analyze(code: str, language: str):
            assert code == "print('hello')"
            assert language == "python"
            return {"issues": [{"title": "Demo"}], "quality_score": 77}

        return analyze

    monkeypatch.setattr(LLMService, "prepare_code_analysis", fake_prepare)
    response = await client.post(
        "/api/v1/scan/instant",
        headers={"Authorization": f"Bearer {create_access_token('owner')}"},
        json={"code": "print('hello')", "language": "python"},
    )
    assert response.status_code == 202, response.text
    analysis_id = response.json()["id"]
    assert response.json()["status"] == "queued"

    async with queue_api_env["sessions"]() as db:
        job = await db.scalar(select(TaskJob).where(TaskJob.task_id == analysis_id))
        assert job is not None and job.kind == TaskJobKind.INSTANT_ANALYSIS
        assert job.payload["code_encrypted"] != "print('hello')"
        assert job.payload["user_id"] == queue_api_env["user"].id

    assert (
        await worker_module.run_worker_once(queue_api_env["sessions"], worker_id="worker-instant")
        is True
    )
    async with queue_api_env["sessions"]() as db:
        record = await db.get(InstantAnalysis, analysis_id)
        assert record.status == "completed"
        assert record.issues_count == 1
        assert record.quality_score == 77
        job = await db.scalar(select(TaskJob).where(TaskJob.task_id == analysis_id))
        assert job.status == TaskJobStatus.SUCCEEDED


async def test_queue_mode_sse_replays_history_and_receives_broker_frames(queue_api_env):
    client = queue_api_env["client"]
    project = queue_api_env["project"]
    created = await client.post("/api/v1/agent-tasks/", json={"project_id": project.id})
    task_id = created.json()["id"]
    async with queue_api_env["sessions"]() as db:
        db.add(
            AgentEvent(
                id="ev-1",
                task_id=task_id,
                event_type="progress",
                sequence=1,
                message="historical",
                created_at=datetime.now(UTC),
            )
        )
        task = await db.get(AgentTask, task_id)
        task.status = AgentTaskStatus.RUNNING
        await db.commit()

    broker = get_broker()
    assert isinstance(broker, MemoryBroker)

    async def publish_live():
        await asyncio.sleep(0.05)
        await broker.publish_event(
            task_id,
            {
                "id": f"{task_id}-2",
                "task_id": task_id,
                "event_type": "progress",
                "type": "progress",
                "message": "live",
                "sequence": 2,
            },
        )
        await broker.publish_event(
            task_id,
            {
                "id": f"{task_id}-3",
                "task_id": task_id,
                "event_type": "task_complete",
                "type": "task_complete",
                "message": "done",
                "sequence": 3,
                "payload": {"status": "completed"},
            },
        )

    publisher = asyncio.create_task(publish_live())
    chunks = []
    async with client.stream(
        "GET",
        f"/api/v1/agent-tasks/{task_id}/events",
        headers={"Authorization": f"Bearer {create_access_token('owner')}"},
    ) as resp:
        assert resp.status_code == 200
        async for line in resp.aiter_lines():
            if line.startswith("event: "):
                chunks.append(line.removeprefix("event: "))
            if "task_complete" in chunks:
                break
    await publisher
    assert "progress" in chunks
    assert "task_complete" in chunks


async def test_sandbox_cleanup_protects_active_tasks(rbac_sessions, monkeypatch):
    user, project = await _owner_project(rbac_sessions)
    async with rbac_sessions() as db:
        db.add(
            AgentTask(
                id="active-agent",
                project_id=project.id,
                created_by=user.id,
                status=AgentTaskStatus.RUNNING,
                engine_version="v2",
            )
        )
        db.add(
            AgentTask(
                id="done-agent",
                project_id=project.id,
                created_by=user.id,
                status=AgentTaskStatus.COMPLETED,
                engine_version="v2",
            )
        )
        db.add(
            AgentTask(
                id="active-scan",
                project_id=project.id,
                created_by=user.id,
                analysis_mode="file_scan",
                status=AgentTaskStatus.RUNNING,
                engine_version="v2",
            )
        )
        await db.commit()
        active = await active_sandbox_task_ids(db)
        assert active == {"active-agent", "active-scan"}

    captured = {}

    async def fake_cleanup(*, max_age_seconds, active_task_ids):
        captured["max_age"] = max_age_seconds
        captured["ids"] = set(active_task_ids)
        return 2

    import app.services.audit_engine.sandbox as sandbox_module

    monkeypatch.setattr(sandbox_module, "cleanup_orphaned_containers", fake_cleanup)
    removed = await cleanup_orphaned_sandboxes(rbac_sessions, max_age_seconds=99)
    assert removed == 2
    assert captured == {"max_age": 99.0, "ids": {"active-agent", "active-scan"}}


async def test_runtime_event_frame_sequence_and_publisher_roundtrip():
    from app.services.audit_engine.runtime import RuntimeEvent

    event = RuntimeEvent(
        task_id="task-y",
        agent_id="orchestrator",
        agent_role="orchestrator",
        phase="hunting",
        event_type="progress",
        message="hunting",
        sequence=7,
    )
    frame = runtime_event_to_sse_dict(event)
    assert frame["sequence"] == 7
    assert frame["event_type"] == "phase_start"
    # The frame must be JSON-serializable for Redis and SSE consumers.
    assert json.loads(json.dumps(frame, default=str))["sequence"] == 7


async def test_worker_agent_handler_passes_resume_payload(queue_api_env, monkeypatch):
    job = TaskJob(
        id="job-agent",
        kind=TaskJobKind.AGENT_AUDIT,
        task_id="agent-task",
        payload={"resume": True, "checkpoint_id": "ckpt-1"},
        status=TaskJobStatus.RUNNING,
    )
    fake = AsyncMock()
    monkeypatch.setattr(agent_tasks, "_execute_agent_task", fake)
    await task_execution._execute_agent_job(job)
    fake.assert_awaited_once_with("agent-task", resume=True, checkpoint_id="ckpt-1")


async def test_worker_control_listener_sets_cancel_event_and_broadcasts(monkeypatch):
    broker = MemoryBroker()
    stop_event = asyncio.Event()
    cancel_events = {"task-cancel": asyncio.Event()}
    calls = []
    monkeypatch.setattr(worker_module, "request_task_cancel", lambda task_id: calls.append(task_id))
    listener = asyncio.create_task(
        worker_module._control_listener(broker, stop_event, cancel_events)
    )
    try:
        await asyncio.sleep(0.02)
        await broker.publish_control("task-cancel", "cancel")
        for _ in range(200):
            if cancel_events["task-cancel"].is_set():
                break
            await asyncio.sleep(0.01)
        assert cancel_events["task-cancel"].is_set()
        assert calls == ["task-cancel"]
    finally:
        stop_event.set()
        listener.cancel()
        await asyncio.gather(listener, return_exceptions=True)


async def test_llm_service_owns_and_closes_adapter(monkeypatch):
    calls = []

    class FakeAdapter:
        closed = False

        async def close(self):
            self.closed = True

    adapter = FakeAdapter()

    def fake_create(config, use_cache=True):
        calls.append((config, use_cache))
        return adapter

    monkeypatch.setattr(LLMFactory, "create_adapter", fake_create)
    service = LLMService()
    config = LLMConfig(LLMProvider.OPENAI, "sk-test", "gpt-4o")
    assert service._default_adapter(config) is adapter
    assert service._default_adapter(config) is adapter
    assert len(calls) == 1 and calls[0][1] is False
    await service.close()
    assert adapter.closed is True


def test_cors_origins_are_explicit_configuration(monkeypatch):
    import app.core.config as core_config

    monkeypatch.setattr(
        core_config.settings, "CORS_ALLOWED_ORIGINS", "https://a.example, https://b.example"
    )
    assert core_config.cors_allowed_origins() == ["https://a.example", "https://b.example"]
    monkeypatch.setattr(core_config.settings, "CORS_ALLOWED_ORIGINS", "")
    assert core_config.cors_allowed_origins() == []


async def test_failed_file_scan_job_reconciles_agent_task_status(rbac_sessions, monkeypatch):
    user, project = await _owner_project(rbac_sessions)
    async with rbac_sessions() as db:
        db.add(
            AgentTask(
                id="scan-fail",
                project_id=project.id,
                created_by=user.id,
                analysis_mode="file_scan",
                status=AgentTaskStatus.PENDING,
                engine_version="v2",
            )
        )
        enqueue_job(db, kind=TaskJobKind.FILE_SCAN, task_id="scan-fail")
        await db.commit()

    async def fake_execute(job, session_factory, cancel_event):
        del session_factory, cancel_event
        raise RuntimeError("配置加载失败")

    monkeypatch.setattr(worker_module, "execute_claimed_job", fake_execute)
    assert await worker_module.run_worker_once(rbac_sessions, worker_id="worker-fail") is True

    async with rbac_sessions() as db:
        task = await db.get(AgentTask, "scan-fail")
        assert task.status == AgentTaskStatus.FAILED
        assert task.error_message == "配置加载失败"
        job = await db.scalar(select(TaskJob).where(TaskJob.task_id == "scan-fail"))
        assert job.status == TaskJobStatus.FAILED
        assert "配置加载失败" in job.last_error


async def test_claim_next_job_orders_by_priority_and_filters_kinds(rbac_sessions):
    now = datetime.now(UTC)
    async with rbac_sessions() as db:
        agent = enqueue_job(
            db,
            kind=TaskJobKind.AGENT_AUDIT,
            task_id="agent-p",
            priority=TaskJobPriority.AGENT_AUDIT,
        )
        scan = enqueue_job(
            db, kind=TaskJobKind.FILE_SCAN, task_id="scan-p", priority=TaskJobPriority.FILE_SCAN
        )
        instant = enqueue_job(
            db,
            kind=TaskJobKind.INSTANT_ANALYSIS,
            task_id="instant-p",
            priority=TaskJobPriority.INSTANT_ANALYSIS,
        )
        for offset, job in enumerate((agent, scan, instant)):
            job.created_at = now - timedelta(seconds=10) + timedelta(seconds=offset)
            job.available_at = now - timedelta(seconds=10)
        await db.commit()

    first = await claim_next_job(rbac_sessions, "worker-p", kinds=(TaskJobKind.INSTANT_ANALYSIS,))
    assert first is not None and first.task_id == "instant-p"
    second = await claim_next_job(rbac_sessions, "worker-p", kinds=(TaskJobKind.AGENT_AUDIT,))
    assert second is not None and second.task_id == "agent-p"
    third = await claim_next_job(rbac_sessions, "worker-p")
    assert third is not None and third.task_id == "scan-p"
    assert await claim_next_job(rbac_sessions, "worker-p", kinds=()) is None


async def test_worker_slot_plan_reserves_interactive_slots_without_starving_general():
    assert worker_module.slot_plan(2, 1) == (1, 1)
    assert worker_module.slot_plan(3, 1) == (2, 1)
    assert worker_module.slot_plan(1, 1) == (1, 0)
    assert worker_module.slot_plan(2, 0) == (2, 0)
    assert worker_module.slot_plan(2, 5) == (1, 1)


async def test_recover_expired_jobs_requeues_instant_and_resumes_agent(rbac_sessions):
    user, project = await _owner_project(rbac_sessions)
    now = datetime.now(UTC)
    expired = now - timedelta(minutes=5)
    async with rbac_sessions() as db:
        db.add(
            AgentTask(
                id="agent-retry",
                project_id=project.id,
                created_by=user.id,
                status=AgentTaskStatus.RUNNING,
                engine_version="v2",
                audit_plan={"run_id": "old-run"},
            )
        )
        db.add(
            InstantAnalysis(
                id="instant-retry",
                user_id=user.id,
                language="python",
                status="analyzing",
                started_at=now - timedelta(minutes=1),
            )
        )
        db.add(
            TaskJob(
                id="job-agent-retry",
                kind=TaskJobKind.AGENT_AUDIT,
                task_id="agent-retry",
                status=TaskJobStatus.RUNNING,
                attempts=1,
                lease_owner="dead-worker",
                lease_expires_at=expired,
            )
        )
        db.add(
            TaskJob(
                id="job-instant-retry",
                kind=TaskJobKind.INSTANT_ANALYSIS,
                task_id="instant-retry",
                status=TaskJobStatus.RUNNING,
                attempts=1,
                lease_owner="dead-worker",
                lease_expires_at=expired,
                resource_key="instant_analysis:owner:legacy",
                resource_slot=1,
            )
        )
        await db.commit()

    import app.core.config as core_config

    original_backoff = core_config.settings.WORKER_RETRY_BACKOFF_SECONDS
    core_config.settings.WORKER_RETRY_BACKOFF_SECONDS = 0
    try:
        assert await recover_expired_jobs(rbac_sessions, now=now) == 2
    finally:
        core_config.settings.WORKER_RETRY_BACKOFF_SECONDS = original_backoff

    async with rbac_sessions() as db:
        agent_task = await db.get(AgentTask, "agent-retry")
        assert agent_task.status == AgentTaskStatus.RUNNING
        assert agent_task.audit_plan["resume_requested"] is True
        agent_job = await db.get(TaskJob, "job-agent-retry")
        assert agent_job.status == TaskJobStatus.QUEUED
        assert agent_job.payload["resume"] is True
        assert agent_job.lease_owner is None
        assert "retry scheduled" in agent_job.last_error

        instant = await db.get(InstantAnalysis, "instant-retry")
        assert instant.status == "queued"
        assert instant.started_at is None
        instant_job = await db.get(TaskJob, "job-instant-retry")
        assert instant_job.status == TaskJobStatus.QUEUED
        assert instant_job.lease_owner is None
        assert instant_job.resource_key == "instant_analysis:owner:legacy"
        assert instant_job.resource_slot is None


async def test_recover_expired_jobs_retries_file_scan_with_remaining_attempts(rbac_sessions):
    user, project = await _owner_project(rbac_sessions)
    now = datetime.now(UTC)
    async with rbac_sessions() as db:
        db.add(
            AgentTask(
                id="scan-retry",
                project_id=project.id,
                created_by=user.id,
                analysis_mode="file_scan",
                status=AgentTaskStatus.RUNNING,
                engine_version="v2",
            )
        )
        db.add(
            TaskJob(
                id="job-scan-retry",
                kind=TaskJobKind.FILE_SCAN,
                task_id="scan-retry",
                status=TaskJobStatus.RUNNING,
                attempts=1,
                lease_owner="dead-worker",
                lease_expires_at=now - timedelta(minutes=5),
            )
        )
        await db.commit()

    import app.core.config as core_config

    original_backoff = core_config.settings.WORKER_RETRY_BACKOFF_SECONDS
    core_config.settings.WORKER_RETRY_BACKOFF_SECONDS = 0
    try:
        assert await recover_expired_jobs(rbac_sessions, now=now) == 1
    finally:
        core_config.settings.WORKER_RETRY_BACKOFF_SECONDS = original_backoff

    async with rbac_sessions() as db:
        task = await db.get(AgentTask, "scan-retry")
        assert task.status == AgentTaskStatus.RUNNING
        assert task.error_message is None
        job = await db.get(TaskJob, "job-scan-retry")
        assert job.status == TaskJobStatus.QUEUED
        assert job.payload == {}
        assert job.lease_owner is None
        assert "retry scheduled" in job.last_error


async def test_recover_expired_jobs_marks_completed_task_job_succeeded(rbac_sessions):
    user, project = await _owner_project(rbac_sessions)
    now = datetime.now(UTC)
    async with rbac_sessions() as db:
        db.add(
            AgentTask(
                id="agent-done",
                project_id=project.id,
                created_by=user.id,
                status=AgentTaskStatus.COMPLETED,
                engine_version="v2",
            )
        )
        db.add(
            TaskJob(
                id="job-agent-done",
                kind=TaskJobKind.AGENT_AUDIT,
                task_id="agent-done",
                status=TaskJobStatus.RUNNING,
                attempts=2,
                lease_owner="dead-worker",
                lease_expires_at=now - timedelta(minutes=5),
            )
        )
        await db.commit()
    assert await recover_expired_jobs(rbac_sessions, now=now) == 1
    async with rbac_sessions() as db:
        job = await db.get(TaskJob, "job-agent-done")
        assert job.status == TaskJobStatus.SUCCEEDED
        assert job.last_error is None


async def test_collect_queue_overview_reports_depth_leases_and_by_kind(rbac_sessions):
    now = datetime.now(UTC)
    async with rbac_sessions() as db:
        db.add_all(
            [
                TaskJob(
                    id="q1",
                    kind=TaskJobKind.INSTANT_ANALYSIS,
                    task_id="t1",
                    status=TaskJobStatus.QUEUED,
                    priority=TaskJobPriority.INSTANT_ANALYSIS,
                    available_at=now - timedelta(seconds=60),
                    created_at=now - timedelta(seconds=30),
                ),
                TaskJob(
                    id="q2",
                    kind=TaskJobKind.AGENT_AUDIT,
                    task_id="t2",
                    status=TaskJobStatus.QUEUED,
                    available_at=now - timedelta(seconds=10),
                    created_at=now - timedelta(seconds=10),
                ),
                TaskJob(
                    id="r1",
                    kind=TaskJobKind.AGENT_AUDIT,
                    task_id="t3",
                    status=TaskJobStatus.RUNNING,
                    lease_owner="worker-a",
                    lease_expires_at=now + timedelta(seconds=60),
                    attempts=1,
                    created_at=now,
                ),
            ]
        )
        await db.commit()
        overview = await collect_queue_overview(db, now=now)

    assert overview["counts"]["queued"] == 2
    assert overview["counts"]["running"] == 1
    assert overview["by_kind"][TaskJobKind.INSTANT_ANALYSIS]["queued"] == 1
    assert overview["by_kind"][TaskJobKind.AGENT_AUDIT]["running"] == 1
    assert overview["oldest_queued_age_seconds"] == 30.0
    assert overview["lease_owners"] == [{"worker_id": "worker-a", "running_jobs": 1}]
    assert overview["running_jobs_total"] == 1
    assert len(overview["running_jobs"]) == 1
    assert overview["running_jobs"][0]["task_id"] == "t3"


async def test_admin_queue_overview_endpoint_requires_admin_and_returns_stats(
    rbac_sessions,
):
    from app.api.v1.endpoints import runtime
    from app.models.user import User

    now = datetime.now(UTC)
    async with rbac_sessions() as db:
        db.add(
            TaskJob(
                id="endpoint-q",
                kind=TaskJobKind.FILE_SCAN,
                task_id="task-e",
                status=TaskJobStatus.QUEUED,
                priority=TaskJobPriority.FILE_SCAN,
                available_at=now,
                created_at=now,
            )
        )
        await db.commit()
        admin = await db.get(User, "system_admin")
        assert admin is not None

    app = FastAPI()
    app.include_router(runtime.router, prefix="/api/v1/admin/runtime")

    async def override_db():
        async with rbac_sessions() as db:
            yield db

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[deps.get_current_admin] = lambda: admin
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        response = await client.get("/api/v1/admin/runtime/queue")
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["counts"]["queued"] == 1
    assert payload["by_kind"][TaskJobKind.FILE_SCAN]["queued"] == 1


async def test_queue_mode_file_scan_creates_unified_agent_task_and_job(queue_api_env):
    client = queue_api_env["client"]
    project = queue_api_env["project"]
    response = await client.post(
        "/api/v1/agent-tasks/",
        json={
            "project_id": project.id,
            "analysis_mode": "file_scan",
            "rule_set_id": "rules-file",
            "prompt_template_id": "prompt-file",
            "target_files": ["app.py"],
            "name": "Quick change scan",
        },
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["analysis_mode"] == "file_scan"
    assert payload["task_type"] == "file_scan"
    assert payload["rule_set_id"] == "rules-file"
    assert payload["prompt_template_id"] == "prompt-file"
    async with queue_api_env["sessions"]() as db:
        task = await db.get(AgentTask, payload["id"])
        assert task.analysis_mode == "file_scan"
        assert task.task_type == "file_scan"
        assert task.engine_mode == "standard"
        assert task.verification_level == "analysis_only"
        job = await db.scalar(select(TaskJob).where(TaskJob.task_id == task.id))
        assert job is not None
        assert job.kind == TaskJobKind.FILE_SCAN
        assert job.priority == TaskJobPriority.FILE_SCAN


async def test_claim_next_job_limits_per_resource_and_reads_live_setting(rbac_sessions):
    now = datetime.now(UTC)
    async with rbac_sessions() as db:
        for offset, (job_id, resource_key) in enumerate(
            (
                ("a1", "instant_analysis:owner:profile-a"),
                ("a2", "instant_analysis:owner:profile-a"),
                ("b1", "instant_analysis:owner:profile-b"),
                ("m1", "instant_analysis:member:profile-a"),
            )
        ):
            db.add(
                TaskJob(
                    id=job_id,
                    kind=TaskJobKind.INSTANT_ANALYSIS,
                    task_id=f"task-{job_id}",
                    payload={},
                    status=TaskJobStatus.QUEUED,
                    priority=TaskJobPriority.INSTANT_ANALYSIS,
                    available_at=now,
                    created_at=now + timedelta(seconds=offset),
                    resource_key=resource_key,
                )
            )
        await db.commit()

    first = await claim_next_job(rbac_sessions, "worker-a")
    assert first is not None and first.id == "a1" and first.resource_slot == 1
    second = await claim_next_job(rbac_sessions, "worker-b")
    assert second is not None and second.id == "b1" and second.resource_slot == 1
    third = await claim_next_job(rbac_sessions, "worker-c")
    assert third is not None and third.id == "m1" and third.resource_slot == 1
    assert await claim_next_job(rbac_sessions, "worker-d") is None

    async with rbac_sessions() as db:
        db.add(
            SystemSetting(
                key="instant_analysis_max_concurrent_per_profile",
                value="2",
            )
        )
        await db.commit()

    fourth = await claim_next_job(rbac_sessions, "worker-e")
    assert fourth is not None and fourth.id == "a2" and fourth.resource_slot == 2

    assert (
        await finish_job(rbac_sessions, first.id, "worker-a", status=TaskJobStatus.SUCCEEDED)
        is True
    )
    async with rbac_sessions() as db:
        finished = await db.get(TaskJob, first.id)
        assert finished.status == TaskJobStatus.SUCCEEDED
        assert finished.resource_slot is None
        assert finished.resource_key == "instant_analysis:owner:profile-a"


async def test_claim_next_job_retries_after_resource_slot_conflict(rbac_sessions, monkeypatch):
    now = datetime.now(UTC)
    async with rbac_sessions() as db:
        db.add(
            SystemSetting(
                key="instant_analysis_max_concurrent_per_profile",
                value="2",
            )
        )
        db.add(
            TaskJob(
                id="slot-holder",
                kind=TaskJobKind.INSTANT_ANALYSIS,
                task_id="task-holder",
                status=TaskJobStatus.RUNNING,
                priority=TaskJobPriority.INSTANT_ANALYSIS,
                available_at=now,
                created_at=now,
                lease_owner="worker-holder",
                resource_key="instant_analysis:owner:profile-a",
                resource_slot=1,
            )
        )
        db.add(
            TaskJob(
                id="slot-contender",
                kind=TaskJobKind.INSTANT_ANALYSIS,
                task_id="task-contender",
                status=TaskJobStatus.QUEUED,
                priority=TaskJobPriority.INSTANT_ANALYSIS,
                available_at=now,
                created_at=now,
                resource_key="instant_analysis:owner:profile-a",
            )
        )
        await db.commit()

    original = task_queue_module._next_free_resource_slot
    calls = 0

    async def collide_once(db, resource_key, limit):
        nonlocal calls
        calls += 1
        if calls == 1:
            return 1
        return await original(db, resource_key, limit)

    monkeypatch.setattr(task_queue_module, "_next_free_resource_slot", collide_once)
    claimed = await claim_next_job(rbac_sessions, "worker-contender")
    assert claimed is not None
    assert claimed.id == "slot-contender"
    assert claimed.resource_slot == 2
    assert calls == 2


async def test_queue_mode_instant_freezes_profile_and_fails_when_disabled(
    queue_api_env, monkeypatch
):
    client = queue_api_env["client"]
    sessions = queue_api_env["sessions"]
    user = queue_api_env["user"]
    headers = {"Authorization": f"Bearer {create_access_token(user.id)}"}
    async with sessions() as db:
        db.add_all(
            [
                LLMConfigProfile(
                    id="profile-a",
                    owner_id=user.id,
                    name="Profile A",
                    llm_config='{"llmProvider":"openai","llmModel":"model-a"}',
                    is_enabled=True,
                    is_default=True,
                ),
                LLMConfigProfile(
                    id="profile-b",
                    owner_id=user.id,
                    name="Profile B",
                    llm_config='{"llmProvider":"openai","llmModel":"model-b"}',
                    is_enabled=True,
                    is_default=False,
                ),
            ]
        )
        await db.commit()

    seen_models: list[str] = []

    async def fake_prepare(self, db_session, rule_set_id=None, prompt_template_id=None, **kwargs):
        del db_session, rule_set_id, prompt_template_id, kwargs
        seen_models.append(self._user_config["llmConfig"].get("llmModel"))

        async def analyze(code: str, language: str):
            del code, language
            return {"issues": [], "quality_score": 91}

        return analyze

    monkeypatch.setattr(LLMService, "prepare_code_analysis", fake_prepare)

    first = await client.post(
        "/api/v1/scan/instant",
        headers=headers,
        json={"code": "print(1)", "language": "python"},
    )
    assert first.status_code == 202, first.text
    first_id = first.json()["id"]
    assert first.json()["llm_config_id"] == "profile-a"

    async with sessions() as db:
        first_job = await db.scalar(select(TaskJob).where(TaskJob.task_id == first_id))
        assert first_job.resource_key == instant_resource_key(user.id, "profile-a")
        assert first_job.payload["llm_config_id"] == "profile-a"
        assert first_job.payload["profile_frozen"] is True
        profile_a = await db.get(LLMConfigProfile, "profile-a")
        profile_b = await db.get(LLMConfigProfile, "profile-b")
        profile_a.is_default = False
        profile_b.is_default = True
        await db.commit()

    second = await client.post(
        "/api/v1/scan/instant",
        headers=headers,
        json={"code": "print(2)", "language": "python"},
    )
    assert second.status_code == 202, second.text
    second_id = second.json()["id"]
    assert second.json()["llm_config_id"] == "profile-b"
    run_now = datetime.now(UTC)
    async with sessions() as db:
        await db.execute(
            update(TaskJob)
            .where(TaskJob.task_id == first_id)
            .values(created_at=run_now - timedelta(seconds=2))
        )
        await db.execute(
            update(TaskJob)
            .where(TaskJob.task_id == second_id)
            .values(created_at=run_now - timedelta(seconds=1))
        )
        await db.commit()

    assert await worker_module.run_worker_once(sessions, worker_id="worker-instant") is True
    assert await worker_module.run_worker_once(sessions, worker_id="worker-instant") is True
    assert seen_models == ["model-a", "model-b"]

    third = await client.post(
        "/api/v1/scan/instant",
        headers=headers,
        json={"code": "print(3)", "language": "python"},
    )
    assert third.status_code == 202, third.text
    third_id = third.json()["id"]
    async with sessions() as db:
        profile_b = await db.get(LLMConfigProfile, "profile-b")
        profile_b.is_enabled = False
        await db.commit()

    assert await worker_module.run_worker_once(sessions, worker_id="worker-instant") is True
    assert seen_models == ["model-a", "model-b"]
    async with sessions() as db:
        record = await db.get(InstantAnalysis, third_id)
        assert record.status == "failed"
        assert "未启用" in (record.error_message or "")
        job = await db.scalar(select(TaskJob).where(TaskJob.task_id == third_id))
        assert job.status == TaskJobStatus.FAILED
        assert job.resource_slot is None


async def test_queue_mode_legacy_instant_payload_resolves_current_default(
    queue_api_env, monkeypatch
):
    sessions = queue_api_env["sessions"]
    user = queue_api_env["user"]
    now = datetime.now(UTC)
    async with sessions() as db:
        db.add(
            LLMConfigProfile(
                id="legacy-default",
                owner_id=user.id,
                name="Current Default",
                llm_config='{"llmProvider":"openai","llmModel":"model-dynamic"}',
                is_enabled=True,
                is_default=True,
            )
        )
        db.add(
            InstantAnalysis(
                id="legacy-instant",
                user_id=user.id,
                language="python",
                status="queued",
            )
        )
        db.add(
            TaskJob(
                id="legacy-job",
                kind=TaskJobKind.INSTANT_ANALYSIS,
                task_id="legacy-instant",
                status=TaskJobStatus.QUEUED,
                priority=TaskJobPriority.INSTANT_ANALYSIS,
                available_at=now,
                payload={
                    "user_id": user.id,
                    "language": "python",
                    "prompt_template_id": None,
                    "llm_config_id": None,
                    "code_encrypted": encrypt_sensitive_data("print('legacy')"),
                },
            )
        )
        await db.commit()

    seen_models: list[str] = []

    async def fake_prepare(self, db_session, rule_set_id=None, prompt_template_id=None, **kwargs):
        del db_session, rule_set_id, prompt_template_id, kwargs
        seen_models.append(self._user_config["llmConfig"].get("llmModel"))

        async def analyze(code: str, language: str):
            del code, language
            return {"issues": [], "quality_score": 80}

        return analyze

    monkeypatch.setattr(LLMService, "prepare_code_analysis", fake_prepare)
    assert await worker_module.run_worker_once(sessions, worker_id="worker-legacy") is True
    assert seen_models == ["model-dynamic"]
    async with sessions() as db:
        record = await db.get(InstantAnalysis, "legacy-instant")
        assert record.status == "completed"
        job = await db.get(TaskJob, "legacy-job")
        assert job.status == TaskJobStatus.SUCCEEDED
