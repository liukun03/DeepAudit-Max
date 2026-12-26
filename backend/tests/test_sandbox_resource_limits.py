"""Sandbox resource limits come from system settings and reach each newly started sandbox."""

from contextlib import asynccontextmanager
from io import BytesIO
from zipfile import ZipFile

import pytest
from audit_engine.test_pipeline import FIXTURE, ScanSandbox, ScriptedLLM, golden_script
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.db.base import Base
from app.models import agent_task as tables
from app.models.project import Project
from app.models.system_setting import SystemSetting
from app.models.user import User
from app.services.audit_engine import AuditPipelineConfig, persistence, run_standalone_audit
from app.services.audit_engine import agents as engine_agents
from app.services.system_settings import (
    SANDBOX_CPU_LIMIT_KEY,
    SANDBOX_MEMORY_LIMIT_MB_KEY,
    SANDBOX_PIDS_LIMIT_KEY,
    get_sandbox_resource_limits,
)


@pytest.fixture
async def sessions(tmp_path):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'audit.sqlite'}")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with factory() as db:
        db.add(User(id="user", email="user@example.test", hashed_password="x"))
        db.add(Project(id="repo", name="Repo", source_type="zip", owner_id="user"))
        db.add(
            tables.AgentTask(id="task", project_id="repo", created_by="user", engine_version="v2")
        )
        await db.commit()
    try:
        yield factory
    finally:
        await engine.dispose()


class _PipelineCaptured(Exception):
    """Stops the stubbed pipeline once the worker has built its config."""


@pytest.mark.parametrize(
    ("saved", "expected"),
    [
        ({}, (1024, 2.0, 256)),
        ({"memory": "4096", "cpu": "3.5", "pids": "512"}, (4096, 3.5, 512)),
        # A stored value outside the accepted range falls back instead of reaching Docker
        ({"memory": "64", "cpu": "nan", "pids": "abc"}, (1024, 2.0, 256)),
    ],
)
async def test_worker_passes_saved_sandbox_limits_to_the_pipeline(
    sessions, monkeypatch, saved, expected
):
    from app.services import zip_storage

    archive = BytesIO()
    with ZipFile(archive, "w") as out:
        out.writestr("source/file.py", "value = 1\n")

    @asynccontextmanager
    async def attachment(project_id, owner_id):
        yield BytesIO(archive.getvalue())

    monkeypatch.setattr(zip_storage, "open_project_zip", attachment)
    keys = {
        "memory": SANDBOX_MEMORY_LIMIT_MB_KEY,
        "cpu": SANDBOX_CPU_LIMIT_KEY,
        "pids": SANDBOX_PIDS_LIMIT_KEY,
    }
    async with sessions() as db:
        db.add_all(SystemSetting(key=keys[name], value=value) for name, value in saved.items())
        await db.commit()
        limits = await get_sandbox_resource_limits(db)
    assert (limits.memory_limit_mb, limits.cpu_limit, limits.pids_limit) == expected

    seen = []

    async def run(config, service, **kwargs):
        seen.append(config)
        raise _PipelineCaptured

    monkeypatch.setattr(persistence, "run_standalone_audit", run)
    # The worker records the failure on the task instead of raising it, retrying once
    # from the same settings.
    await persistence.run_v2_task_worker("task", sessions)

    assert len(seen) >= 1
    for config in seen:
        assert (
            config.sandbox_memory_limit_mb,
            config.sandbox_cpu_limit,
            config.sandbox_pids_limit,
        ) == expected


@pytest.mark.parametrize(
    ("memory_mb", "memory_limit"),
    [(1024, "1024m"), (2048, "2048m"), (512, "512m")],
)
async def test_orchestrator_starts_the_sandbox_with_the_configured_limits(
    monkeypatch, memory_mb, memory_limit
):
    specs = []

    def make_sandbox(spec):
        specs.append(spec)
        return ScanSandbox(spec)

    monkeypatch.setattr(engine_agents.orchestrator, "PersistentSandbox", make_sandbox)
    result = await run_standalone_audit(
        AuditPipelineConfig(
            project_root=FIXTURE,
            sandbox_memory_limit_mb=memory_mb,
            sandbox_cpu_limit=3.5,
            sandbox_pids_limit=512,
        ),
        ScriptedLLM(golden_script),
    )
    assert result.status == "completed", (result.error, result.warnings)
    (spec,) = specs
    assert (spec.memory_limit, spec.cpu_limit, spec.pids_limit) == (memory_limit, 3.5, 512)


def test_pipeline_config_rejects_limits_outside_the_supported_range():
    for field, value in (
        ("sandbox_memory_limit_mb", 128),
        ("sandbox_memory_limit_mb", 70000),
        ("sandbox_cpu_limit", 0.25),
        ("sandbox_cpu_limit", float("inf")),
        ("sandbox_pids_limit", 16),
    ):
        with pytest.raises(ValueError):
            AuditPipelineConfig(project_root=FIXTURE, **{field: value})
