"""Add file-level fast scan mode and rule/template references to agent tasks."""

import sqlalchemy as sa
from alembic import op

revision = "025_file_scan_mode"
down_revision = "024_context_artifacts"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "agent_tasks",
        sa.Column(
            "analysis_mode",
            sa.String(length=20),
            server_default="agent_audit",
            nullable=False,
        ),
    )
    op.add_column("agent_tasks", sa.Column("rule_set_id", sa.String(length=36), nullable=True))
    op.add_column(
        "agent_tasks", sa.Column("prompt_template_id", sa.String(length=36), nullable=True)
    )
    op.create_index(op.f("ix_agent_tasks_analysis_mode"), "agent_tasks", ["analysis_mode"])


def downgrade() -> None:
    op.drop_index(op.f("ix_agent_tasks_analysis_mode"), table_name="agent_tasks")
    op.drop_column("agent_tasks", "prompt_template_id")
    op.drop_column("agent_tasks", "rule_set_id")
    op.drop_column("agent_tasks", "analysis_mode")
