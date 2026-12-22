"""Add per-user default flag to LLM configuration profiles."""

import sqlalchemy as sa
from alembic import op

revision = "014_add_default_llm_config"
down_revision = "013_add_llm_config_profiles"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "llm_configs",
        sa.Column("is_default", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    connection = op.get_bind()
    rows = connection.execute(
        sa.text(
            "SELECT id, owner_id FROM llm_configs "
            "ORDER BY owner_id, is_enabled DESC, created_at ASC, id ASC"
        )
    ).mappings()
    chosen: set[str] = set()
    for row in rows:
        owner_id = row["owner_id"]
        if owner_id in chosen:
            continue
        chosen.add(owner_id)
        connection.execute(
            sa.text("UPDATE llm_configs SET is_default = :value WHERE id = :id"),
            {"value": True, "id": row["id"]},
        )


def downgrade() -> None:
    op.drop_column("llm_configs", "is_default")
