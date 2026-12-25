"""Add explicit task outcome and per-run execution records."""

import sqlalchemy as sa
from alembic import op

revision = "023_task_runs_outcome"
down_revision = "022_project_member_unique"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "agent_task_runs",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("task_id", sa.String(length=36), nullable=False),
        sa.Column("worker_instance", sa.Integer(), nullable=True),
        sa.Column("worker_pid", sa.Integer(), nullable=True),
        sa.Column("status", sa.String(length=32), server_default="running", nullable=False),
        sa.Column("outcome", sa.String(length=32), nullable=True),
        sa.Column("source_fingerprint", sa.String(length=128), nullable=True),
        sa.Column("source_revision", sa.String(length=64), nullable=True),
        sa.Column(
            "resume_requested", sa.Boolean(), server_default="0", nullable=False
        ),
        sa.Column("auto_retry_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("active_duration_ms", sa.Integer(), server_default="0", nullable=False),
        sa.Column(
            "started_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=True,
        ),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=True,
        ),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["task_id"], ["agent_tasks.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_agent_task_runs_task_id"), "agent_task_runs", ["task_id"])
    op.create_index(op.f("ix_agent_task_runs_status"), "agent_task_runs", ["status"])


def downgrade() -> None:
    op.drop_index(op.f("ix_agent_task_runs_status"), table_name="agent_task_runs")
    op.drop_index(op.f("ix_agent_task_runs_task_id"), table_name="agent_task_runs")
    op.drop_table("agent_task_runs")
