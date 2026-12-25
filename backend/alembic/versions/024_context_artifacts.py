"""Add content-addressed context artifact storage for checkpoint snapshots."""

import sqlalchemy as sa
from alembic import op

revision = "024_context_artifacts"
down_revision = "023_task_runs_outcome"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "agent_context_artifacts",
        sa.Column("id", sa.String(length=128), nullable=False),
        sa.Column("task_id", sa.String(length=36), nullable=False),
        sa.Column("content_hash", sa.String(length=64), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=True,
        ),
        sa.ForeignKeyConstraint(["task_id"], ["agent_tasks.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_agent_context_artifacts_task_id"),
        "agent_context_artifacts",
        ["task_id"],
        unique=False,
    )
    op.create_index(
        "ix_agent_context_artifacts_task_hash",
        "agent_context_artifacts",
        ["task_id", "content_hash"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_agent_context_artifacts_task_hash", table_name="agent_context_artifacts")
    op.drop_index(
        op.f("ix_agent_context_artifacts_task_id"), table_name="agent_context_artifacts"
    )
    op.drop_table("agent_context_artifacts")
