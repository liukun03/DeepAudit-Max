"""Log center API, middleware and recording tests."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta

import httpx
import pytest
import sqlalchemy as sa
from fastapi import FastAPI, HTTPException, Request
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.db.base import Base
from app.models.log_entry import LogEntry
from app.models.user import User
from app.services import log_center
from app.services.log_center import (
    LogCenterMiddleware,
    action_for_route,
    module_for_path,
    record_log,
    reset_log_write_breaker,
    resource_for_route,
)


@pytest.fixture
async def log_sessions():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")

    @sa.event.listens_for(engine.sync_engine, "connect")
    def enable_foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")

    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            db.add_all(
                [
                    User(
                        id="admin",
                        username="admin",
                        email="admin@example.org",
                        full_name="Administrator",
                        hashed_password="unused",
                        role="admin",
                        is_superuser=True,
                        is_active=True,
                    ),
                    User(
                        id="member",
                        username="member",
                        email="member@example.org",
                        full_name="Member",
                        hashed_password="unused",
                        role="member",
                        is_superuser=False,
                        is_active=True,
                    ),
                ]
            )
            await db.commit()
        yield sessions
    finally:
        await engine.dispose()


@pytest.fixture
async def logs_client(log_sessions, mock_settings, monkeypatch):
    from app.api import deps
    from app.api.v1.api import api_router
    from app.core.security import create_access_token
    from app.db.session import get_db

    async def test_db():
        async with log_sessions() as db:
            yield db

    monkeypatch.setattr(deps, "settings", mock_settings)
    app = FastAPI()
    app.include_router(api_router)
    app.dependency_overrides[get_db] = test_db
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://test",
        headers={"Authorization": f"Bearer {create_access_token('admin')}"},
    ) as client:
        yield client


def _headers(user_id: str) -> dict[str, str]:
    from app.core.security import create_access_token

    return {"Authorization": f"Bearer {create_access_token(user_id)}"}


async def _seed(sessions, entries):
    async with sessions() as db:
        db.add_all(entries)
        await db.commit()


def _entry(**overrides):
    now = datetime.now(UTC)
    values = {
        "category": "operation",
        "level": "info",
        "success": True,
        "action": "task.create",
        "module": "agent_tasks",
        "username": "member",
        "user_id": "member",
        "path": "/api/v1/agent-tasks",
        "method": "POST",
        "status_code": 200,
        "created_at": now,
    }
    values.update(overrides)
    return LogEntry(**values)


@pytest.mark.asyncio
async def test_admin_lists_filters_stats_and_exports_logs(logs_client, log_sessions):
    now = datetime.now(UTC)
    await _seed(
        log_sessions,
        [
            _entry(created_at=now - timedelta(minutes=3)),
            _entry(
                category="security",
                level="warning",
                success=False,
                action="api.post",
                module="auth",
                username="intruder",
                user_id=None,
                status_code=403,
                created_at=now - timedelta(minutes=2),
            ),
            _entry(
                category="system",
                level="error",
                success=False,
                action="system.unhandled_exception",
                module="agent_tasks",
                path="/api/v1/agent-tasks/abc/start",
                status_code=500,
                created_at=now - timedelta(hours=1),
            ),
        ],
    )

    all_rows = (await logs_client.get("/logs")).json()
    assert all_rows["total"] == 3
    assert [item["action"] for item in all_rows["items"]] == [
        "api.post",
        "task.create",
        "system.unhandled_exception",
    ]

    security = (await logs_client.get("/logs", params={"category": "security"})).json()
    assert security["total"] == 1
    assert security["items"][0]["username"] == "intruder"

    failures = (
        await logs_client.get("/logs", params={"success": "false", "level": "error"})
    ).json()
    assert failures["total"] == 1
    assert failures["items"][0]["action"] == "system.unhandled_exception"

    searched = (await logs_client.get("/logs", params={"search": "intruder"})).json()
    assert searched["total"] == 1

    paged = (await logs_client.get("/logs", params={"skip": 1, "limit": 1})).json()
    assert paged["total"] == 3
    assert len(paged["items"]) == 1

    stats = (await logs_client.get("/logs/stats")).json()
    assert stats["total"] == 3
    assert stats["errors"] == 1
    assert stats["active_users_24h"] == 1
    assert stats["by_category"]["security"] == 1

    exported = await logs_client.get("/logs/export", params={"category": "security"})
    assert exported.status_code == 200
    assert exported.headers["content-type"].startswith("text/csv")
    assert "intruder" in exported.text
    assert exported.text.startswith("\ufeffcreated_at,category")


@pytest.mark.asyncio
async def test_non_admin_cannot_read_logs(logs_client):
    response = await logs_client.get("/logs", headers=_headers("member"))
    assert response.status_code == 403
    stats = await logs_client.get("/logs/stats", headers=_headers("member"))
    assert stats.status_code == 403


@pytest.mark.asyncio
async def test_middleware_records_mutating_requests_and_security_denials(log_sessions, monkeypatch):
    monkeypatch.setattr(log_center, "AsyncSessionLocal", log_sessions)
    reset_log_write_breaker()
    app = FastAPI()
    app.add_middleware(LogCenterMiddleware)

    class FakeUser:
        id = "member"
        username = "member"
        email = "member@example.org"
        full_name = "Member"

    @app.post("/api/v1/projects")
    async def create_project(request: Request):
        request.state.user = FakeUser()
        return {"ok": True}

    @app.get("/api/v1/projects")
    async def list_projects():
        return {"items": []}

    @app.post("/api/v1/users")
    async def create_user(request: Request):
        request.state.user = FakeUser()
        raise HTTPException(status_code=403, detail="forbidden")

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app, raise_app_exceptions=False),
        base_url="http://test",
    ) as client:
        assert (await client.post("/api/v1/projects")).status_code == 200
        assert (await client.get("/api/v1/projects")).status_code == 200
        assert (await client.post("/api/v1/users")).status_code == 403

    async with log_sessions() as db:
        rows = (
            (await db.execute(sa.select(LogEntry).order_by(LogEntry.created_at.asc())))
            .scalars()
            .all()
        )
    assert len(rows) == 2
    operation, security = rows
    assert operation.category == "operation"
    assert operation.action == "project.create"
    assert operation.username == "member"
    assert operation.status_code == 200
    assert operation.method == "POST"
    assert operation.path == "/api/v1/projects"
    assert security.category == "security"
    assert security.status_code == 403
    assert security.success is False
    reset_log_write_breaker()


@pytest.mark.asyncio
async def test_record_log_resolves_username_and_truncates_detail(log_sessions):
    async with log_sessions() as db:
        await record_log(
            category="auth",
            action="auth.login.failed",
            level="warning",
            success=False,
            user_id="member",
            detail={"reason": "invalid_credentials", "payload": "x" * 20000},
            session_factory=log_sessions,
        )
        row = (await db.execute(sa.select(LogEntry))).scalar_one()
    assert row.user_id == "member"
    assert row.username == "member"
    assert row.level == "warning"
    assert len(row.detail) <= log_center._MAX_DETAIL_CHARS
    assert "invalid_credentials" in row.detail


def test_route_metadata_helpers():
    assert module_for_path("/api/v1/agent-tasks/abc/start") == "agent_tasks"
    assert module_for_path("/api/v1/admin/runtime/containers/x/start") == "runtime"
    assert action_for_route("POST", "/api/v1/projects/") == "project.create"
    assert action_for_route("DELETE", "/api/v1/rules/{rule_set_id}") == "rule_set.delete"
    assert action_for_route("POST", "/api/v1/unknown") == "api.post"
    assert resource_for_route(
        "/api/v1/projects/{project_id}/members/{member_id}", "/api/v1/projects/p1/members/m1"
    ) == (
        "member",
        "m1",
    )
    assert resource_for_route("/api/v1/users/{user_id}", "/api/v1/users/u1") == ("user", "u1")
    assert resource_for_route(
        "/api/v1/agent-tasks/{task_id}/findings/{finding_id}", "/api/v1/agent-tasks/t1/findings/f1"
    ) == (
        "finding",
        "f1",
    )


@pytest.mark.asyncio
async def test_login_writes_auth_log(log_sessions, monkeypatch):
    from app.api.v1.endpoints import auth
    from app.core import security
    from app.db.session import get_db

    async def test_db():
        async with log_sessions() as db:
            yield db

    async with log_sessions() as db:
        user = await db.get(User, "member")
        user.hashed_password = await asyncio.to_thread(security.get_password_hash, "secret123")
        await db.commit()

    monkeypatch.setattr(log_center, "AsyncSessionLocal", log_sessions)
    reset_log_write_breaker()
    auth.reset_login_rate_limiter()
    app = FastAPI()
    app.include_router(auth.router, prefix="/auth")
    app.dependency_overrides[get_db] = test_db
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app, raise_app_exceptions=False),
        base_url="http://test",
    ) as client:
        response = await client.post(
            "/auth/login",
            data={"username": "member", "password": "secret123"},
        )
    assert response.status_code == 200

    async with log_sessions() as db:
        row = (
            await db.execute(sa.select(LogEntry).where(LogEntry.action == "auth.login.success"))
        ).scalar_one()
    assert row.category == "auth"
    assert row.username == "member"
    assert row.ip_address is not None
    reset_log_write_breaker()


async def test_model_call_log_is_toggleable_and_masks_config_changes(log_sessions, monkeypatch):
    from app.services.log_center import (
        config_diff,
        record_model_call_log,
        set_runtime_model_calls_enabled,
    )

    monkeypatch.setattr(log_center, "AsyncSessionLocal", log_sessions)
    reset_log_write_breaker()
    set_runtime_model_calls_enabled(False)
    await record_model_call_log(
        action="model.chat",
        provider="openrouter",
        model="gpt-x",
        purpose="agent_audit",
        duration_ms=120,
        usage={"total_tokens": 42},
    )
    async with log_sessions() as db:
        count = await db.scalar(sa.select(sa.func.count()).select_from(LogEntry))
    assert count == 0

    set_runtime_model_calls_enabled(True)
    await record_model_call_log(
        action="model.chat",
        provider="openrouter",
        model="gpt-x",
        purpose="agent_audit",
        duration_ms=120,
        usage={"total_tokens": 42},
        log_context={"task_id": "task-1", "user_id": "member"},
    )
    async with log_sessions() as db:
        row = (await db.execute(sa.select(LogEntry))).scalar_one()
    assert row.category == "model"
    assert row.action == "model.chat"
    assert row.resource_type == "task"
    assert row.resource_id == "task-1"
    assert row.user_id == "member"

    changed = config_diff(
        {"api_key": "secret-value", "enabled": True, "name": "a"},
        {"api_key": "new-secret", "enabled": False, "name": "a"},
    )
    assert changed["api_key"] == {"before": "***", "after": "***"}
    assert changed["enabled"] == {"before": True, "after": False}
    assert "name" not in changed
    set_runtime_model_calls_enabled(False)


async def test_sandbox_event_log_records_task_context(log_sessions, monkeypatch):
    from app.services.log_center import record_sandbox_log

    monkeypatch.setattr(log_center, "AsyncSessionLocal", log_sessions)
    reset_log_write_breaker()
    await record_sandbox_log(
        task_id="task-9",
        action="sandbox.started",
        user_id="member",
        profile="base",
        image="qzaudit/sandbox-base:latest",
        duration_ms=800,
        extra={"languages": ["python"]},
    )
    async with log_sessions() as db:
        row = (await db.execute(sa.select(LogEntry))).scalar_one()
    assert row.category == "sandbox"
    assert row.module == "sandbox"
    assert row.action == "sandbox.started"
    assert row.resource_type == "task" and row.resource_id == "task-9"
    assert row.user_id == "member"
    assert '"profile": "base"' in row.detail


async def test_log_retention_purges_only_old_entries(log_sessions):
    from app.services.log_retention import purge_expired_logs

    now = datetime.now(UTC)
    await _seed(
        log_sessions,
        [
            _entry(action="old.entry", created_at=now - timedelta(days=45)),
            _entry(action="recent.entry", created_at=now - timedelta(days=3)),
        ],
    )
    removed = await purge_expired_logs(log_sessions, retention_days=30, now=now)
    assert removed == 1
    async with log_sessions() as db:
        actions = (await db.scalars(sa.select(LogEntry.action))).all()
    assert actions == ["recent.entry"]
    assert await purge_expired_logs(log_sessions, retention_days=0, now=now) == 0


async def test_system_settings_expose_log_controls_and_record_config_changes(logs_client):
    initial = (await logs_client.get("/config/system-settings")).json()
    assert initial["logModelCallsEnabled"] is False
    assert initial["logRetentionDays"] == 30

    updated = await logs_client.put(
        "/config/system-settings",
        json={"logModelCallsEnabled": True, "logRetentionDays": 14},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["logModelCallsEnabled"] is True
    assert updated.json()["logRetentionDays"] == 14

    rejected = await logs_client.put(
        "/config/system-settings", json={"logRetentionDays": 99999}
    )
    assert rejected.status_code == 400
    current = (await logs_client.get("/config/system-settings")).json()
    assert current["logRetentionDays"] == 14



async def test_middleware_merges_request_log_detail(log_sessions, monkeypatch):
    from app.services.log_center import set_request_log_detail

    monkeypatch.setattr(log_center, "AsyncSessionLocal", log_sessions)
    reset_log_write_breaker()
    app = FastAPI()
    app.add_middleware(LogCenterMiddleware)

    @app.put("/api/v1/rules/{rule_set_id}")
    async def update_rule(rule_set_id: str, request: Request):
        set_request_log_detail(request, {"changes": {"name": {"before": "a", "after": "b"}}})
        return {"id": rule_set_id}

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        assert (await client.put("/api/v1/rules/r-1")).status_code == 200

    async with log_sessions() as db:
        row = (await db.execute(sa.select(LogEntry))).scalar_one()
    assert row.action == "rule_set.update"
    assert row.resource_type == "rule_set"
    assert row.resource_id == "r-1"
    assert '"before": "a"' in row.detail
    reset_log_write_breaker()


async def test_llm_service_records_model_call_log_when_enabled(log_sessions, monkeypatch):
    from app.services.llm import service as llm_service_module
    from app.services.llm.factory import LLMFactory
    from app.services.llm.types import LLMConfig, LLMProvider, LLMResponse, LLMUsage
    from app.services.log_center import set_runtime_model_calls_enabled

    class FakeAdapter:
        async def close(self):
            return None

        async def complete(self, request):
            del request
            return LLMResponse(
                content="ok",
                finish_reason="stop",
                usage=LLMUsage(prompt_tokens=11, completion_tokens=7, total_tokens=18),
            )

    monkeypatch.setattr(LLMFactory, "create_adapter", lambda *args, **kwargs: FakeAdapter())
    monkeypatch.setattr(log_center, "AsyncSessionLocal", log_sessions)
    reset_log_write_breaker()
    set_runtime_model_calls_enabled(True)
    try:
        service = llm_service_module.LLMService(
            {"llmConfig": {"llmProvider": "openai", "llmApiKey": "sk-test", "llmModel": "gpt-x"}}
        )
        service._config = LLMConfig(LLMProvider.OPENAI, "sk-test", "gpt-x")
        service.log_context = {"task_id": "task-7", "user_id": "member", "purpose": "agent_audit"}
        result = await service.chat_completion([{"role": "user", "content": "hi"}])
        await service.close()
    finally:
        set_runtime_model_calls_enabled(False)
    assert result["content"] == "ok"

    async with log_sessions() as db:
        rows = (await db.execute(sa.select(LogEntry))).scalars().all()
    assert len(rows) == 1
    row = rows[0]
    assert row.category == "model"
    assert row.action == "model.chat"
    assert row.resource_type == "task" and row.resource_id == "task-7"
    assert '"total_tokens": 18' in row.detail
    assert row.duration_ms is not None
