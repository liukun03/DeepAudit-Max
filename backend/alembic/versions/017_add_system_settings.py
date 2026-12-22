"""Add persistent system settings table."""

import sqlalchemy as sa
from alembic import op

revision = "017_add_system_settings"
down_revision = "016_add_must_change_password"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "system_settings",
        sa.Column("key", sa.String(length=100), primary_key=True),
        sa.Column("value", sa.Text(), nullable=False, server_default=""),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_table("system_settings")
