"""Regression coverage for per-resource task job slots and active-task backfill."""

import json
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from sqlalchemy.exc import IntegrityError

from alembic import command

PREVIOUS = "027_worker_instance_bigint"
REVISION = "028_task_job_resource_slots"
INDEX_NAME = "uq_task_jobs_running_resource_slot"


def _insert_job(
    conn,
    job_id: str,
    *,
    kind: str = "instant_analysis",
    status: str = "queued",
    task_id: str | None = None,
    payload: dict | None = None,
    created_at: str = "2026-01-01 00:00:00",
) -> None:
    conn.execute(
        sa.text(
            "INSERT INTO task_jobs "
            "(id, kind, task_id, payload, status, priority, attempts, available_at, "
            "lease_owner, created_at) "
            "VALUES (:id, :kind, :task_id, :payload, :status, 20, 0, :created_at, "
            "'worker', :created_at)"
        ),
        {
            "id": job_id,
            "kind": kind,
            "task_id": task_id or job_id,
            "payload": json.dumps(payload) if payload is not None else None,
            "status": status,
            "created_at": created_at,
        },
    )


def test_task_job_resource_slots_backfill_and_constraints(tmp_path, mock_settings):
    path = tmp_path / "migration.db"
    mock_settings.DATABASE_URL = f"sqlite+aiosqlite:///{path}"
    config = Config()
    config.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "alembic"))
    engine = sa.create_engine(f"sqlite:///{path}")
    try:
        command.upgrade(config, PREVIOUS)
        with engine.begin() as conn:
            conn.execute(
                sa.text(
                    "INSERT INTO instant_analyses "
                    "(id, user_id, language, status, llm_config_id) "
                    "VALUES ('analysis-fallback', 'user-2', 'python', 'queued', 'profile-c')"
                )
            )
            _insert_job(
                conn,
                "run-a1",
                status="running",
                payload={"user_id": "user-1", "llm_config_id": "profile-a"},
                created_at="2026-01-01 00:00:01",
            )
            _insert_job(
                conn,
                "run-a2",
                status="running",
                payload={"user_id": "user-1", "llm_config_id": "profile-a"},
                created_at="2026-01-01 00:00:02",
            )
            _insert_job(
                conn,
                "queue-a",
                status="queued",
                payload={"user_id": "user-1", "llm_config_id": "profile-a"},
                created_at="2026-01-01 00:00:03",
            )
            _insert_job(
                conn,
                "run-b",
                status="running",
                payload={"user_id": "user-1", "llm_config_id": "profile-b"},
                created_at="2026-01-01 00:00:04",
            )
            _insert_job(
                conn,
                "run-other-user",
                status="running",
                payload={"user_id": "user-2", "llm_config_id": "profile-a"},
                created_at="2026-01-01 00:00:05",
            )
            _insert_job(
                conn,
                "analysis-fallback",
                status="queued",
                payload={"user_id": "user-2"},
                created_at="2026-01-01 00:00:06",
            )
            _insert_job(
                conn,
                "agent-run",
                kind="agent_audit",
                status="running",
                payload={"user_id": "user-1"},
                created_at="2026-01-01 00:00:07",
            )

        command.upgrade(config, REVISION)
        with engine.connect() as conn:
            assert MigrationContext.configure(conn).get_current_revision() == REVISION
            columns = {item["name"]: item for item in sa.inspect(conn).get_columns("task_jobs")}
            assert isinstance(columns["resource_key"]["type"], sa.String)
            assert isinstance(columns["resource_slot"]["type"], sa.Integer)
            indexes = {item["name"]: item for item in sa.inspect(conn).get_indexes("task_jobs")}
            assert INDEX_NAME in indexes
            assert indexes[INDEX_NAME]["unique"] == 1

            rows = {
                row.id: row
                for row in conn.execute(
                    sa.text("SELECT id, resource_key, resource_slot FROM task_jobs ORDER BY id")
                )
            }
            a_key = "instant_analysis:user-1:profile-a"
            assert rows["run-a1"].resource_key == a_key
            assert rows["run-a1"].resource_slot == 1
            assert rows["run-a2"].resource_key == a_key
            assert rows["run-a2"].resource_slot == 2
            assert rows["queue-a"].resource_key == a_key
            assert rows["queue-a"].resource_slot is None
            assert rows["run-b"].resource_key == "instant_analysis:user-1:profile-b"
            assert rows["run-b"].resource_slot == 1
            assert rows["run-other-user"].resource_key == "instant_analysis:user-2:profile-a"
            assert rows["run-other-user"].resource_slot == 1
            assert rows["analysis-fallback"].resource_key == "instant_analysis:user-2:profile-c"
            assert rows["analysis-fallback"].resource_slot is None
            assert rows["agent-run"].resource_key is None
            assert rows["agent-run"].resource_slot is None

        with pytest.raises(IntegrityError):
            with engine.begin() as conn:
                _insert_job(
                    conn,
                    "duplicate-running-slot",
                    status="running",
                    payload={"user_id": "user-1", "llm_config_id": "profile-a"},
                )
                conn.execute(
                    sa.text(
                        "UPDATE task_jobs SET resource_key = :key, resource_slot = 1 "
                        "WHERE id = 'duplicate-running-slot'"
                    ),
                    {"key": a_key},
                )

        with engine.begin() as conn:
            _insert_job(
                conn,
                "queued-duplicate-slot",
                status="queued",
                payload={"user_id": "user-1", "llm_config_id": "profile-a"},
            )
            conn.execute(
                sa.text(
                    "UPDATE task_jobs SET resource_key = :key, resource_slot = 1 "
                    "WHERE id = 'queued-duplicate-slot'"
                ),
                {"key": a_key},
            )

        command.downgrade(config, PREVIOUS)
        with engine.connect() as conn:
            assert MigrationContext.configure(conn).get_current_revision() == PREVIOUS
            columns = {item["name"] for item in sa.inspect(conn).get_columns("task_jobs")}
            assert "resource_key" not in columns
            assert "resource_slot" not in columns
            indexes = {item["name"] for item in sa.inspect(conn).get_indexes("task_jobs")}
            assert INDEX_NAME not in indexes

        command.upgrade(config, REVISION)
        with engine.connect() as conn:
            assert MigrationContext.configure(conn).get_current_revision() == REVISION
            slots = conn.execute(
                sa.text(
                    "SELECT id, resource_slot FROM task_jobs "
                    "WHERE resource_key = :key AND status = 'running' ORDER BY resource_slot"
                ),
                {"key": a_key},
            ).all()
            assert [row.resource_slot for row in slots] == [1, 2]
    finally:
        engine.dispose()
