"""Regression coverage for dropping the legacy audit tables."""

from pathlib import Path

import sqlalchemy as sa
from alembic.config import Config
from alembic.runtime.migration import MigrationContext

from alembic import command

PREVIOUS = "025_file_scan_mode"
REVISION = "026_drop_legacy_audit_tables"


def test_drop_legacy_audit_tables_upgrade_and_downgrade(tmp_path, mock_settings):
    path = tmp_path / "migration.db"
    mock_settings.DATABASE_URL = f"sqlite+aiosqlite:///{path}"
    config = Config()
    config.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "alembic"))
    engine = sa.create_engine(f"sqlite:///{path}")
    insert_job = sa.text(
        "INSERT INTO task_jobs (id, kind, task_id, payload) VALUES (:id, :kind, :task_id, '{}')"
    )
    try:
        command.upgrade(config, PREVIOUS)
        with engine.begin() as conn:
            conn.execute(insert_job, {"id": "legacy", "kind": "fast_scan", "task_id": "old"})
            conn.execute(insert_job, {"id": "agent", "kind": "agent_audit", "task_id": "current"})

        command.upgrade(config, REVISION)
        with engine.connect() as conn:
            assert MigrationContext.configure(conn).get_current_revision() == REVISION
            tables = set(sa.inspect(conn).get_table_names())
            assert "audit_tasks" not in tables
            assert "audit_issues" not in tables
            assert conn.execute(
                sa.text("SELECT id FROM task_jobs ORDER BY id")
            ).scalars().all() == ["agent"]

        command.downgrade(config, PREVIOUS)
        with engine.connect() as conn:
            assert MigrationContext.configure(conn).get_current_revision() == PREVIOUS
            tables = set(sa.inspect(conn).get_table_names())
            assert {"audit_tasks", "audit_issues"} <= tables
            columns = {column["name"] for column in sa.inspect(conn).get_columns("audit_tasks")}
            assert {"project_id", "created_by", "total_files", "quality_score"} <= columns
    finally:
        engine.dispose()
