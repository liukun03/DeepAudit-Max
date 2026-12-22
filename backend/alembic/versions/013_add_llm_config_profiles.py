"""Add multi-profile LLM configurations and task config selection."""

import json
import uuid
from datetime import UTC, datetime

import sqlalchemy as sa
from alembic import op

revision = "013_add_llm_config_profiles"
down_revision = "012_add_user_token_version"
branch_labels = None
depends_on = None


def _default_name(llm_config: dict) -> str:
    provider = str(llm_config.get("llmProvider") or "").strip()
    model = str(llm_config.get("llmModel") or "").strip()
    label = " / ".join(part for part in (provider, model) if part)
    return (label or "Default")[:100]


def upgrade() -> None:
    op.create_table(
        "llm_configs",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column(
            "owner_id",
            sa.String(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("llm_config", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("is_enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("is_public", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_llm_configs_owner_id", "llm_configs", ["owner_id"])

    connection = op.get_bind()
    rows = connection.execute(
        sa.text("SELECT user_id, llm_config FROM user_configs")
    ).mappings()
    for row in rows:
        raw = row["llm_config"]
        if not raw:
            continue
        try:
            parsed = json.loads(raw)
        except (TypeError, ValueError):
            continue
        if not isinstance(parsed, dict) or not parsed:
            continue
        connection.execute(
            sa.text(
                "INSERT INTO llm_configs "
                "(id, owner_id, name, llm_config, is_enabled, is_public, created_at) "
                "VALUES (:id, :owner_id, :name, :llm_config, :is_enabled, :is_public, :created_at)"
            ),
            {
                "id": str(uuid.uuid4()),
                "owner_id": row["user_id"],
                "name": _default_name(parsed),
                "llm_config": raw,
                "is_enabled": True,
                "is_public": False,
                "created_at": datetime.now(UTC),
            },
        )


def downgrade() -> None:
    op.drop_index("ix_llm_configs_owner_id", table_name="llm_configs")
    op.drop_table("llm_configs")