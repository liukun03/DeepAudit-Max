"""Track administrator approval for self-registered accounts."""

import sqlalchemy as sa
from alembic import op

revision = "019_add_user_approval_status"
down_revision = "018_restrict_public_llm_configs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "approval_status",
            sa.String(length=20),
            nullable=False,
            server_default="approved",
        ),
    )
    op.create_index(
        op.f("ix_users_approval_status"), "users", ["approval_status"], unique=False
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_users_approval_status"), table_name="users")
    op.drop_column("users", "approval_status")
