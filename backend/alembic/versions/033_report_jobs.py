"""Background report export jobs with on-demand finding translation."""

revision = "033_report_jobs"
down_revision = "032_log_entries"
branch_labels = None
depends_on = None


def upgrade() -> None:
    import sqlalchemy as sa
    from alembic import op

    op.create_table(
        "agent_report_jobs",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "task_id",
            sa.String(36),
            sa.ForeignKey("agent_tasks.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "project_id",
            sa.String(36),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "created_by",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("format", sa.String(16), nullable=False),
        sa.Column("locale", sa.String(16), nullable=False, server_default="en-US"),
        sa.Column("options", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False, server_default="queued"),
        sa.Column("progress_current", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("progress_total", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("content", sa.LargeBinary(), nullable=True),
        sa.Column("filename", sa.String(255), nullable=True),
        sa.Column("media_type", sa.String(100), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_agent_report_jobs_task_id", "agent_report_jobs", ["task_id"])
    op.create_index("ix_agent_report_jobs_project_id", "agent_report_jobs", ["project_id"])
    op.create_index("ix_agent_report_jobs_status", "agent_report_jobs", ["status"])


def downgrade() -> None:
    from alembic import op

    op.drop_index("ix_agent_report_jobs_status", table_name="agent_report_jobs")
    op.drop_index("ix_agent_report_jobs_project_id", table_name="agent_report_jobs")
    op.drop_index("ix_agent_report_jobs_task_id", table_name="agent_report_jobs")
    op.drop_table("agent_report_jobs")