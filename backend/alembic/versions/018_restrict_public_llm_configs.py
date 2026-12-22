"""Restrict public LLM configurations to system administrators."""

import sqlalchemy as sa

from alembic import op

revision = "018_restrict_public_llm_configs"
down_revision = "017_add_system_settings"
branch_labels = None
depends_on = None


def upgrade() -> None:
    users = sa.table(
        "users",
        sa.column("id", sa.String()),
        sa.column("role", sa.String()),
    )
    profiles = sa.table(
        "llm_configs",
        sa.column("owner_id", sa.String()),
        sa.column("is_public", sa.Boolean()),
    )
    member_ids = sa.select(users.c.id).where(
        sa.or_(users.c.role.is_(None), users.c.role != "admin")
    )
    op.get_bind().execute(
        profiles.update()
        .where(
            profiles.c.is_public.is_(True),
            profiles.c.owner_id.in_(member_ids),
        )
        .values(is_public=False)
    )


def downgrade() -> None:
    # Revoked visibility cannot be restored safely because the previous values are unknown.
    pass
