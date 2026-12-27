"""Create the unified log center table.

Revision ID: 032_log_entries
Revises: 031_remove_quick_profile
"""

revision = "032_log_entries"
down_revision = "031_remove_quick_profile"
branch_labels = None
depends_on = None


def upgrade() -> None:
    import sqlalchemy as sa
    from alembic import op

    op.create_table(
        "log_entries",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("category", sa.String(32), nullable=False, server_default="operation"),
        sa.Column("level", sa.String(16), nullable=False, server_default="info"),
        sa.Column("success", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("user_id", sa.String(36), nullable=True),
        sa.Column("username", sa.String(150), nullable=True),
        sa.Column("module", sa.String(64), nullable=True),
        sa.Column("action", sa.String(160), nullable=False),
        sa.Column("resource_type", sa.String(64), nullable=True),
        sa.Column("resource_id", sa.String(160), nullable=True),
        sa.Column("status_code", sa.Integer(), nullable=True),
        sa.Column("method", sa.String(10), nullable=True),
        sa.Column("path", sa.String(500), nullable=True),
        sa.Column("ip_address", sa.String(64), nullable=True),
        sa.Column("user_agent", sa.String(500), nullable=True),
        sa.Column("duration_ms", sa.Integer(), nullable=True),
        sa.Column("detail", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=True,
        ),
    )
    op.create_index("ix_log_entries_category", "log_entries", ["category"])
    op.create_index("ix_log_entries_level", "log_entries", ["level"])
    op.create_index("ix_log_entries_user_id", "log_entries", ["user_id"])
    op.create_index("ix_log_entries_username", "log_entries", ["username"])
    op.create_index("ix_log_entries_module", "log_entries", ["module"])
    op.create_index("ix_log_entries_action", "log_entries", ["action"])
    op.create_index("ix_log_entries_resource_id", "log_entries", ["resource_id"])
    op.create_index("ix_log_entries_created_at", "log_entries", ["created_at"])
    op.create_index("ix_log_entries_category_created_at", "log_entries", ["category", "created_at"])
    op.create_index("ix_log_entries_level_created_at", "log_entries", ["level", "created_at"])


def downgrade() -> None:
    from alembic import op

    op.drop_table("log_entries")