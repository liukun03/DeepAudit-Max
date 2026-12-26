"""Regression coverage for routing findings reviewed without dynamic proof to needs_review."""

from pathlib import Path

import sqlalchemy as sa
from alembic.config import Config
from alembic.runtime.migration import MigrationContext

from alembic import command

PREVIOUS = "028_task_job_resource_slots"
REVISION = "029_finding_needs_review_split"


def _insert_finding(conn, finding_id: str, *, status: str, is_verified: bool, tier: str) -> None:
    conn.execute(
        sa.text(
            "INSERT INTO agent_findings "
            "(id, task_id, vulnerability_type, severity, title, status, is_verified, "
            "verification_tier) VALUES (:id, 'task-1', 'sql_injection', 'high', :id, :status, "
            ":is_verified, :tier)"
        ),
        {
            "id": finding_id,
            "status": status,
            "is_verified": is_verified,
            "tier": tier,
        },
    )


def _statuses(conn) -> dict:
    return {
        row.id: (row.status, bool(row.is_verified))
        for row in conn.execute(
            sa.text("SELECT id, status, is_verified FROM agent_findings ORDER BY id")
        )
    }


def test_finding_needs_review_split_upgrade_and_downgrade(tmp_path, mock_settings):
    path = tmp_path / "migration.db"
    mock_settings.DATABASE_URL = f"sqlite+aiosqlite:///{path}"
    config = Config()
    config.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "alembic"))
    engine = sa.create_engine(f"sqlite:///{path}")
    before = {
        "poc": ("verified", True, "tier_a_poc"),
        "script": ("verified", True, "tier_b_script"),
        "static": ("verified", True, "tier_c_static"),
        "inconclusive-a": ("new", False, "tier_a_poc"),
        "inconclusive-b": ("new", False, "tier_b_script"),
        "inconclusive-c": ("new", False, "tier_c_static"),
        "unreviewed": ("new", False, "unverified"),
        "false-positive": ("false_positive", False, "tier_c_static"),
        "fixed": ("fixed", True, "tier_c_static"),
    }
    try:
        command.upgrade(config, PREVIOUS)
        with engine.begin() as conn:
            for finding_id, (status, is_verified, tier) in before.items():
                _insert_finding(
                    conn, finding_id, status=status, is_verified=is_verified, tier=tier
                )

        command.upgrade(config, REVISION)
        with engine.connect() as conn:
            assert MigrationContext.configure(conn).get_current_revision() == REVISION
            assert _statuses(conn) == {
                # Dynamic confirmations keep the verified status
                "poc": ("verified", True),
                "script": ("verified", True),
                # A static confirmation gets its own tier; inconclusive runs await a human
                "static": ("static_confirmed", False),
                "inconclusive-a": ("needs_review", False),
                "inconclusive-b": ("needs_review", False),
                "inconclusive-c": ("needs_review", False),
                # Untouched: never verified, rejected, or already decided by a human
                "unreviewed": ("new", False),
                "false-positive": ("false_positive", False),
                "fixed": ("fixed", True),
            }

        # The downgrade restores the previous labels exactly
        command.downgrade(config, PREVIOUS)
        with engine.connect() as conn:
            assert MigrationContext.configure(conn).get_current_revision() == PREVIOUS
            assert _statuses(conn) == {
                "poc": ("verified", True),
                "script": ("verified", True),
                "static": ("verified", True),
                "inconclusive-a": ("new", False),
                "inconclusive-b": ("new", False),
                "inconclusive-c": ("new", False),
                "unreviewed": ("new", False),
                "false-positive": ("false_positive", False),
                "fixed": ("fixed", True),
            }

        # Re-running the upgrade gives the same result
        command.upgrade(config, REVISION)
        with engine.connect() as conn:
            assert MigrationContext.configure(conn).get_current_revision() == REVISION
            statuses = _statuses(conn)
        assert statuses["static"] == ("static_confirmed", False)
        assert statuses["inconclusive-c"] == ("needs_review", False)
    finally:
        engine.dispose()
