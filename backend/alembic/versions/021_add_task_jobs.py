"""Add the durable task job queue used by the API/Worker split."""

import sqlalchemy as sa
from alembic import op

revision = "021_task_jobs"
down_revision = "020_instant_analysis_state"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "task_jobs",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("kind", sa.String(length=40), nullable=False),
        sa.Column("task_id", sa.String(length=36), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=True),
        sa.Column(
            "status", sa.String(length=20), server_default="queued", nullable=False
        ),
        sa.Column("priority", sa.Integer(), server_default="0", nullable=False),
        sa.Column("attempts", sa.Integer(), server_default="0", nullable=False),
        sa.Column(
            "available_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column("lease_owner", sa.String(length=100), nullable=True),
        sa.Column("lease_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=True,
        ),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_task_jobs_kind"), "task_jobs", ["kind"], unique=False)
    op.create_index(op.f("ix_task_jobs_task_id"), "task_jobs", ["task_id"], unique=False)
    op.create_index(op.f("ix_task_jobs_status"), "task_jobs", ["status"], unique=False)
    op.create_index(
        "ix_task_jobs_claim",
        "task_jobs",
        ["status", "priority", "available_at", "created_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_task_jobs_claim", table_name="task_jobs")
    op.drop_index(op.f("ix_task_jobs_status"), table_name="task_jobs")
    op.drop_index(op.f("ix_task_jobs_task_id"), table_name="task_jobs")
    op.drop_index(op.f("ix_task_jobs_kind"), table_name="task_jobs")
    op.drop_table("task_jobs")