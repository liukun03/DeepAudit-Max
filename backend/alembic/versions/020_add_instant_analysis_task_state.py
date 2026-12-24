"""Track queue and execution state for instant analyses."""

import sqlalchemy as sa
from alembic import op

revision = "020_instant_analysis_state"
down_revision = "019_add_user_approval_status"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "instant_analyses",
        sa.Column(
            "status",
            sa.String(length=20),
            nullable=False,
            server_default="completed",
        ),
    )
    op.add_column("instant_analyses", sa.Column("error_message", sa.Text(), nullable=True))
    op.add_column(
        "instant_analyses",
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "instant_analyses",
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "instant_analyses",
        sa.Column("prompt_template_id", sa.String(length=255), nullable=True),
    )
    op.add_column(
        "instant_analyses",
        sa.Column("llm_config_id", sa.String(length=255), nullable=True),
    )
    op.create_index(
        op.f("ix_instant_analyses_status"),
        "instant_analyses",
        ["status"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_instant_analyses_status"), table_name="instant_analyses")
    op.drop_column("instant_analyses", "llm_config_id")
    op.drop_column("instant_analyses", "prompt_template_id")
    op.drop_column("instant_analyses", "completed_at")
    op.drop_column("instant_analyses", "started_at")
    op.drop_column("instant_analyses", "error_message")
    op.drop_column("instant_analyses", "status")
