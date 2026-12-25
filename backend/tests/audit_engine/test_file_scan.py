"""File-level fast scan runner tests."""

from __future__ import annotations

from unittest.mock import AsyncMock

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.db.base import Base
from app.models.agent_task import (
    AgentEvent,
    AgentFinding,
    AgentTask,
    AgentTaskRun,
    AgentTaskStatus,
    AnalysisMode,
    AuditSlice,
)
from app.models.project import Project
from app.models.user import User
from app.services.audit_engine import fast_scan


async def _sessions(tmp_path):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with factory() as db:
        db.add(User(id="user", email="user@example.test", hashed_password="x"))
        db.add(Project(id="project", name="Small Change", source_type="zip", owner_id="user"))
        db.add(
            AgentTask(
                id="scan-task",
                project_id="project",
                created_by="user",
                analysis_mode=AnalysisMode.FILE_SCAN,
                engine_version="v2",
                status=AgentTaskStatus.PENDING,
                target_files=["changed.py"],
                max_concurrency=2,
                rule_set_id="rules-1",
                prompt_template_id="prompt-1",
            )
        )
        await db.commit()
    return engine, factory


async def test_file_scan_runs_one_pass_per_file_and_writes_agent_findings(tmp_path, monkeypatch):
    engine, factory = await _sessions(tmp_path)
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "changed.py").write_text("print(eval(user_input))\n", encoding="utf-8")
    (workspace / "ignored.py").write_text("print('ignore')\n", encoding="utf-8")

    prepare_calls = []
    closed = []

    class FakeLLMService:
        def __init__(self, user_config=None):
            self.user_config = user_config

        async def prepare_code_analysis(self, db, rule_set_id=None, prompt_template_id=None):
            prepare_calls.append((rule_set_id, prompt_template_id))
            assert rule_set_id == "rules-1" and prompt_template_id == "prompt-1"

            async def analyze(code, language):
                assert "eval(user_input)" in code and language == "python"
                return {
                    "issues": [
                        {
                            "type": "security",
                            "severity": "high",
                            "title": "Unsafe eval",
                            "description": "User input reaches eval.",
                            "suggestion": "Avoid eval.",
                            "line": 1,
                            "code_snippet": "eval(user_input)",
                            "rule_code": "SEC001",
                        }
                    ],
                    "quality_score": 42,
                }

            return analyze

        async def close(self):
            closed.append(True)

    monkeypatch.setattr(fast_scan, "LLMService", FakeLLMService)
    loader = AsyncMock(return_value=workspace)
    await fast_scan.run_file_scan_task("scan-task", factory, workspace_loader=loader)

    assert prepare_calls == [("rules-1", "prompt-1")]
    assert closed == [True]
    async with factory() as db:
        task = await db.get(AgentTask, "scan-task")
        assert task.status == AgentTaskStatus.COMPLETED
        assert task.total_files == 1 and task.analyzed_files == 1
        assert task.findings_count == 1 and task.high_count == 1
        assert task.quality_score == 42
        findings = (await db.scalars(select(AgentFinding))).all()
        assert len(findings) == 1
        finding = findings[0]
        assert finding.title == "Unsafe eval"
        assert finding.file_path == "changed.py"
        assert finding.line_start == 1
        assert finding.matched_rule_code == "SEC001"
        assert finding.severity == "high"
        assert finding.critic_verdict is None
        slices = (await db.scalars(select(AuditSlice))).all()
        assert len(slices) == 1 and slices[0].status == "completed"
        assert slices[0].slice_key == "changed.py"
        run = await db.get(AgentTaskRun, task.audit_plan["run_id"])
        assert run is not None and run.outcome == "completed"
        events = (await db.scalars(select(AgentEvent))).all()
        assert any(event.event_type == "task_complete" for event in events)
    await engine.dispose()


async def test_file_scan_without_rule_set_uses_default_analyze_code(tmp_path, monkeypatch):
    engine, factory = await _sessions(tmp_path)
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "changed.py").write_text("x = 1\n", encoding="utf-8")
    calls = []

    class FakeLLMService:
        def __init__(self, user_config=None):
            del user_config

        async def analyze_code(self, code, language):
            del language
            calls.append(code)
            return {
                "issues": [
                    {
                        "type": "bug",
                        "severity": "low",
                        "title": "Simple bug",
                        "line": 1,
                        "description": "demo",
                    }
                ],
                "quality_score": 80,
            }

        async def close(self):
            pass

    monkeypatch.setattr(fast_scan, "LLMService", FakeLLMService)
    async with factory() as db:
        task = await db.get(AgentTask, "scan-task")
        task.rule_set_id = None
        task.prompt_template_id = None
        await db.commit()
    await fast_scan.run_file_scan_task(
        "scan-task", factory, workspace_loader=AsyncMock(return_value=workspace)
    )
    assert calls == ["x = 1\n"]
    async with factory() as db:
        task = await db.get(AgentTask, "scan-task")
        assert task.status == AgentTaskStatus.COMPLETED
        findings = (await db.scalars(select(AgentFinding))).all()
        assert len(findings) == 1 and findings[0].title == "Simple bug"
    await engine.dispose()
