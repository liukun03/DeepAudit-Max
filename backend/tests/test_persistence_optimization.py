"""Persistence write-amplification and retention regression tests."""

import json
from datetime import UTC, datetime, timedelta

from sqlalchemy import BigInteger, event, select

from app.models.agent_task import (
    AgentCheckpoint,
    AgentContextArtifact,
    AgentEvent,
    AgentTask,
    AgentTaskRun,
    AgentTaskStatus,
)
from app.models.project import Project
from app.models.user import User
from app.services.audit_engine.blackboard import (
    AuditSlice,
    CandidateFinding,
    SastSignal,
)
from app.services.audit_engine.event_journal import TaskEventJournal
from app.services.audit_engine.persistence import (
    _claim_run,
    load_resume_state,
    persist_checkpoint,
    persist_runtime_events,
    sync_pipeline_state,
)
from app.services.audit_engine.pipeline import (
    AuditCoverage,
    AuditPipelineResult,
    AuditUsage,
)
from app.services.audit_engine.runtime import RuntimeEvent
from app.services.task_retention import purge_expired_task_data


def _snapshot(*, slices, signals, findings, status="running") -> AuditPipelineResult:
    return AuditPipelineResult(
        task_id="persist-task",
        phase="hunting",
        status=status,
        repo_stats={"total_files": 3, "languages": {"python": 3}},
        blackboard_notes={"defense_primitives": {}, "taint_spec": {}},
        slices=slices,
        signals=signals,
        findings=findings,
        agent_nodes=[],
        usage=AuditUsage(),
        coverage=AuditCoverage(
            slices_total=len(slices),
            slices_completed=sum(item.status == "completed" for item in slices),
            signals_total=len(signals),
        ),
        warnings=[],
    )


def _slice(key="slice-1", status="pending"):
    return AuditSlice(
        slice_id=key,
        slice_type="entrypoint_module",
        priority="P1",
        title=key,
        target_files=[f"{key}.py"],
        status=status,
    )


def _signal(key="sig-1", severity="high", triage="pending"):
    return SastSignal(
        signal_id=key,
        tool_name="bandit",
        rule_id="B608",
        cwe_id="CWE-89",
        severity=severity,
        file_path="app.py",
        line_start=10,
        line_end=12,
        message="possible sql injection",
        snippet="cursor.execute(q)",
        cluster_key="app.py:10",
        triage_status=triage,
    )


def _finding(key="find-1", title="SQL injection", severity="high"):
    return CandidateFinding(
        finding_id=key,
        slice_id="slice-1",
        signal_id="sig-1",
        author_agent_id="hunter-1",
        title=title,
        vulnerability_type="sql_injection",
        cwe_id="CWE-89",
        severity=severity,
        file_path="app.py",
        line_start=10,
        line_end=12,
        summary="query built from request input",
        hard_gate_passed=True,
    )


def test_agent_task_run_worker_instance_uses_bigint():
    assert isinstance(AgentTaskRun.__table__.c.worker_instance.type, BigInteger)


async def _seed_task(sessions):
    async with sessions() as db:
        user = await db.get(User, "owner")
        if user is None:
            user = User(id="owner", email="owner@example.test", hashed_password="x")
            db.add(user)
        project = await db.get(Project, "persist-project")
        if project is None:
            project = Project(
                id="persist-project", name="Persist", source_type="zip", owner_id=user.id
            )
            db.add(project)
        task = AgentTask(
            id="persist-task",
            project_id=project.id,
            created_by=user.id,
            engine_version="v2",
            status=AgentTaskStatus.PENDING,
        )
        db.add(task)
        await db.commit()
        return task.id


async def test_delta_sync_skips_unchanged_slice_signal_and_finding_rows(rbac_sessions):
    task_id = await _seed_task(rbac_sessions)
    slices = [_slice("slice-1"), _slice("slice-2")]
    signals = [_signal("sig-1"), _signal("sig-2")]
    findings = [_finding("find-1"), _finding("find-2")]
    await sync_pipeline_state(
        rbac_sessions, task_id, _snapshot(slices=slices, signals=signals, findings=findings)
    )

    engine = rbac_sessions.kw["bind"].sync_engine
    updates: list[str] = []

    def record_updates(conn, cursor, statement, parameters, context, executemany):
        del conn, cursor, parameters, context, executemany
        normalized = " ".join(statement.split()).lower()
        if normalized.startswith("update "):
            updates.append(normalized.split()[1])

    event.listen(engine, "before_cursor_execute", record_updates)
    try:
        changed_slices = [slices[0].model_copy(update={"status": "completed"}), slices[1]]
        changed_signals = [
            signals[0].model_copy(update={"triage_status": "confirmed"}),
            signals[1],
        ]
        changed_findings = [
            findings[0].model_copy(update={"title": "Updated SQL injection"}),
            findings[1],
        ]
        checkpoint = {
            "agent_id": "orchestrator",
            "agent_name": "Audit orchestrator",
            "agent_type": "orchestrator",
            "status": "running",
            "checkpoint_type": "write_result",
            "state_data": {"phase": "hunting"},
            "metadata": {
                "blackboard_delta": {
                    "slices": {"slice-1": {"status": "completed"}},
                    "signals": {"sig-1": {"triage_status": "confirmed"}},
                    "findings": {"find-1": {"title": "Updated SQL injection"}},
                }
            },
        }
        await sync_pipeline_state(
            rbac_sessions,
            task_id,
            _snapshot(slices=changed_slices, signals=changed_signals, findings=changed_findings),
            checkpoint=checkpoint,
        )
    finally:
        event.remove(engine, "before_cursor_execute", record_updates)

    table_updates = [
        table
        for table in updates
        if table
        in {
            "audit_slices",
            "audit_sast_signals",
            "agent_findings",
        }
    ]
    assert table_updates.count("audit_slices") == 1
    assert table_updates.count("audit_sast_signals") == 1
    assert table_updates.count("agent_findings") == 1

    async with rbac_sessions() as db:
        from app.models.agent_task import AgentFinding, AuditSastSignal, AuditSlice

        finding = await db.scalar(
            select(AgentFinding).where(AgentFinding.title == "Updated SQL injection")
        )
        assert finding is not None
        signal = await db.scalar(
            select(AuditSastSignal).where(AuditSastSignal.task_id == task_id).limit(1)
        )
        assert signal is not None and signal.triage_status == "confirmed"
        slice_row = await db.scalar(
            select(AuditSlice).where(
                AuditSlice.task_id == task_id, AuditSlice.slice_key == "slice-1"
            )
        )
        assert slice_row is not None and slice_row.status == "completed"


async def test_retention_purges_old_terminal_task_history_only(rbac_sessions, monkeypatch):
    import app.core.config as core_config

    task_id = await _seed_task(rbac_sessions)
    now = datetime.now(UTC)
    old = now - timedelta(days=10)
    async with rbac_sessions() as db:
        active = AgentTask(
            id="active-task",
            project_id="persist-project",
            created_by="owner",
            engine_version="v2",
            status=AgentTaskStatus.RUNNING,
        )
        db.add(active)
        task = await db.get(AgentTask, task_id)
        task.status = AgentTaskStatus.COMPLETED
        task.completed_at = old
        db.add_all(
            [
                AgentEvent(
                    id="term-old-event",
                    task_id=task_id,
                    event_type="progress",
                    sequence=1,
                    created_at=old,
                ),
                AgentEvent(
                    id="term-new-event",
                    task_id=task_id,
                    event_type="progress",
                    sequence=2,
                    created_at=now,
                ),
                AgentEvent(
                    id="active-old-event",
                    task_id="active-task",
                    event_type="progress",
                    sequence=1,
                    created_at=old,
                ),
                AgentCheckpoint(
                    id="term-old-ckpt",
                    task_id=task_id,
                    agent_id="hunter-1",
                    agent_name="Hunter",
                    agent_type="hunter",
                    status="completed",
                    state_data="{}",
                    created_at=old,
                ),
                AgentCheckpoint(
                    id="term-new-ckpt",
                    task_id=task_id,
                    agent_id="hunter-1",
                    agent_name="Hunter",
                    agent_type="hunter",
                    status="completed",
                    state_data="{}",
                    created_at=now,
                ),
            ]
        )
        await db.commit()

    monkeypatch.setattr(core_config.settings, "TASK_EVENT_RETENTION_DAYS", 5)
    monkeypatch.setattr(core_config.settings, "TASK_CHECKPOINT_RETENTION_DAYS", 5)
    deleted = await purge_expired_task_data(rbac_sessions, now=now)
    assert deleted == {"events": 1, "checkpoints": 1}

    async with rbac_sessions() as db:
        assert await db.get(AgentEvent, "term-old-event") is None
        assert await db.get(AgentEvent, "term-new-event") is not None
        assert await db.get(AgentEvent, "active-old-event") is not None
        assert await db.get(AgentCheckpoint, "term-old-ckpt") is None
        assert await db.get(AgentCheckpoint, "term-new-ckpt") is not None

    monkeypatch.setattr(core_config.settings, "TASK_EVENT_RETENTION_DAYS", 0)
    monkeypatch.setattr(core_config.settings, "TASK_CHECKPOINT_RETENTION_DAYS", 0)
    assert await purge_expired_task_data(rbac_sessions, now=now) == {"events": 0, "checkpoints": 0}


async def test_batched_event_journal_flushes_in_order_and_closes(rbac_sessions):
    task_id = await _seed_task(rbac_sessions)
    async with rbac_sessions() as db:
        task = await db.get(AgentTask, task_id)
        task.status = AgentTaskStatus.RUNNING
        task.audit_plan = {"run_id": "run-journal", "auto_retry_count": 0}
        await db.commit()

    batches: list[list[int]] = []

    async def flush_batch(events):
        batches.append([event.sequence for event in events])
        await persist_runtime_events(rbac_sessions, events, run_id="run-journal")

    journal = TaskEventJournal(flush_batch, batch_size=2, flush_interval=0.01)
    try:
        for sequence in (1, 2, 3):
            await journal.add(
                RuntimeEvent(
                    task_id=task_id,
                    agent_id="orchestrator",
                    agent_role="orchestrator",
                    phase="hunting",
                    event_type="progress",
                    message=f"event {sequence}",
                    sequence=sequence,
                )
            )
        await journal.flush()
        await journal.add(
            RuntimeEvent(
                task_id=task_id,
                agent_id="orchestrator",
                agent_role="orchestrator",
                phase="hunting",
                event_type="progress",
                message="event 4",
                sequence=4,
            )
        )
    finally:
        await journal.close()

    assert [seq for batch in batches for seq in batch] == [1, 2, 3, 4]
    async with rbac_sessions() as db:
        rows = (
            await db.scalars(
                select(AgentEvent)
                .where(AgentEvent.task_id == task_id)
                .order_by(AgentEvent.sequence)
            )
        ).all()
        assert [row.sequence for row in rows] == [1, 2, 3, 4]


async def test_claim_creates_explicit_run_and_sync_records_task_outcome(rbac_sessions):
    task_id = await _seed_task(rbac_sessions)
    claim = await _claim_run(rbac_sessions, task_id, "run-explicit", resume=False, scheduled=False)
    assert claim is not None
    async with rbac_sessions() as db:
        task = await db.get(AgentTask, task_id)
        assert task.status == AgentTaskStatus.RUNNING
        run = await db.get(AgentTaskRun, "run-explicit")
        assert run is not None
        assert run.task_id == task_id
        assert run.status == "running"
        assert run.worker_pid is not None
        assert run.finished_at is None

    snapshot = _snapshot(
        slices=[_slice("slice-1", status="completed")],
        signals=[],
        findings=[],
        status="budget_exhausted",
    )
    await sync_pipeline_state(rbac_sessions, task_id, snapshot, run_id="run-explicit")

    async with rbac_sessions() as db:
        task = await db.get(AgentTask, task_id)
        assert task.status == AgentTaskStatus.COMPLETED
        run = await db.get(AgentTaskRun, "run-explicit")
        assert run.status == "budget_exhausted"
        assert run.outcome == "budget_exhausted"
        assert run.finished_at is not None


async def test_checkpoint_externalizes_large_context_artifacts_and_rehydrates(rbac_sessions):
    task_id = await _seed_task(rbac_sessions)
    claim = await _claim_run(rbac_sessions, task_id, "run-artifact", resume=False, scheduled=False)
    assert claim is not None
    big_output = "line\n" * 5000
    state = {
        "version": 1,
        "task_id": task_id,
        "agent_id": "hunter-1",
        "role": "hunter",
        "status": "running",
        "state": {"iterations": 1, "tool_calls": 1},
        "context": {
            "messages": [
                {"role": "system", "content": "rules"},
                {"role": "user", "content": "task"},
                {"role": "tool", "content": "[spilled]", "name": "read_code"},
            ],
            "artifacts": {"call-1": big_output},
            "protected": [],
            "summaries": {},
        },
        "budget": None,
    }
    record = {
        "agent_id": "hunter-1",
        "agent_name": "Hunter",
        "agent_type": "hunter",
        "status": "running",
        "checkpoint_type": "turn",
        "state_data": state,
    }
    await persist_checkpoint(rbac_sessions, task_id, record, run_id="run-artifact")

    async with rbac_sessions() as db:
        row = await db.scalar(
            select(AgentCheckpoint).where(
                AgentCheckpoint.task_id == task_id,
                AgentCheckpoint.agent_id == "hunter-1",
            )
        )
        assert row is not None
        stored = json.loads(row.state_data)
        marker = stored["context"]["artifacts"]["call-1"]
        assert isinstance(marker, dict) and "$artifact" in marker
        assert len(row.state_data) < len(big_output)
        artifact = await db.scalar(
            select(AgentContextArtifact).where(AgentContextArtifact.task_id == task_id)
        )
        assert artifact is not None and artifact.content == big_output

    restored = await load_resume_state(rbac_sessions, task_id)
    assert restored is not None
    hunter = restored["nodes"]["hunter-1"]["checkpoint_state"]
    assert hunter["context"]["artifacts"]["call-1"] == big_output
