"""Regression coverage for 64-bit task-run worker identities."""

from pathlib import Path

import sqlalchemy as sa
from alembic.config import Config
from alembic.runtime.migration import MigrationContext

from alembic import command

PREVIOUS = "026_drop_legacy_audit_tables"
REVISION = "027_worker_instance_bigint"
WORKER_INSTANCE = 6_288_415_228_203_090_104


def test_worker_instance_bigint_upgrade_and_downgrade(tmp_path, mock_settings):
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
                    "INSERT INTO agent_task_runs "
                    "(id, task_id, worker_instance, status) "
                    "VALUES ('run-1', 'task-1', :worker_instance, 'running')"
                ),
                {"worker_instance": WORKER_INSTANCE},
            )

        command.upgrade(config, REVISION)
        with engine.connect() as conn:
            assert MigrationContext.configure(conn).get_current_revision() == REVISION
            column = next(
                item
                for item in sa.inspect(conn).get_columns("agent_task_runs")
                if item["name"] == "worker_instance"
            )
            assert isinstance(column["type"], sa.BigInteger)
            assert (
                conn.execute(
                    sa.text("SELECT worker_instance FROM agent_task_runs WHERE id = 'run-1'")
                ).scalar_one()
                == WORKER_INSTANCE
            )

        with engine.begin() as conn:
            conn.execute(
                sa.text("UPDATE agent_task_runs SET worker_instance = 1234 WHERE id = 'run-1'")
            )

        command.downgrade(config, PREVIOUS)
        with engine.connect() as conn:
            assert MigrationContext.configure(conn).get_current_revision() == PREVIOUS
            column = next(
                item
                for item in sa.inspect(conn).get_columns("agent_task_runs")
                if item["name"] == "worker_instance"
            )
            assert isinstance(column["type"], sa.Integer)
            assert not isinstance(column["type"], sa.BigInteger)
    finally:
        engine.dispose()
