"""Drop the legacy audit task and issue tables."""

import sqlalchemy as sa
from alembic import op

revision = "026_drop_legacy_audit_tables"
down_revision = "025_file_scan_mode"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(sa.text("DELETE FROM task_jobs WHERE kind = 'fast_scan'"))
    op.drop_table("audit_issues")
    op.drop_table("audit_tasks")


def downgrade() -> None:
    op.create_table(
        "audit_tasks",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("project_id", sa.String(), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("created_by", sa.String(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("task_type", sa.String(), nullable=False),
        sa.Column("status", sa.String(), server_default="pending", nullable=False),
        sa.Column("branch_name", sa.String(), nullable=True),
        sa.Column("exclude_patterns", sa.Text(), server_default="[]", nullable=True),
        sa.Column("scan_config", sa.Text(), server_default="{}", nullable=True),
        sa.Column("total_files", sa.Integer(), server_default="0", nullable=False),
        sa.Column("scanned_files", sa.Integer(), server_default="0", nullable=False),
        sa.Column("total_lines", sa.Integer(), server_default="0", nullable=False),
        sa.Column("issues_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("quality_score", sa.Float(), server_default="0.0", nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_audit_tasks_status"), "audit_tasks", ["status"], unique=False)
    op.create_table(
        "audit_issues",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("task_id", sa.String(), sa.ForeignKey("audit_tasks.id"), nullable=False),
        sa.Column("file_path", sa.String(), nullable=False),
        sa.Column("line_number", sa.Integer(), nullable=True),
        sa.Column("column_number", sa.Integer(), nullable=True),
        sa.Column("issue_type", sa.String(), nullable=False),
        sa.Column("severity", sa.String(), nullable=False),
        sa.Column("title", sa.String(), nullable=True),
        sa.Column("message", sa.Text(), nullable=True),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("suggestion", sa.Text(), nullable=True),
        sa.Column("code_snippet", sa.Text(), nullable=True),
        sa.Column("ai_explanation", sa.Text(), nullable=True),
        sa.Column("status", sa.String(), server_default="open", nullable=False),
        sa.Column("resolved_by", sa.String(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
