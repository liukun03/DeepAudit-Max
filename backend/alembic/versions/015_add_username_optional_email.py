"""Add usernames for login and make email optional."""

import re

import sqlalchemy as sa
from alembic import op

revision = "015_add_username_optional_email"
down_revision = "014_add_default_llm_config"
branch_labels = None
depends_on = None


def _base_username(email: str | None, user_id: str) -> str:
    candidate = ""
    if email and "@" in email:
        candidate = email.split("@", 1)[0]
    candidate = re.sub(r"\s+", "", candidate).strip()
    if not candidate:
        candidate = f"user_{user_id[:8]}"
    return candidate[:90]


def upgrade() -> None:
    op.add_column("users", sa.Column("username", sa.String(length=100), nullable=True))
    op.create_index("ix_users_username", "users", ["username"], unique=True)

    connection = op.get_bind()
    rows = connection.execute(
        sa.text("SELECT id, email, full_name FROM users ORDER BY created_at ASC NULLS LAST, id ASC")
    ).mappings().all()
    used: set[str] = set()
    for row in rows:
        base = _base_username(row["email"], row["id"])
        candidate = base
        suffix = 2
        while candidate.casefold() in used:
            candidate = f"{base}_{suffix}"[:100]
            suffix += 1
        used.add(candidate.casefold())
        connection.execute(
            sa.text("UPDATE users SET username = :username WHERE id = :id"),
            {"username": candidate, "id": row["id"]},
        )

    with op.batch_alter_table("users") as batch_op:
        batch_op.alter_column("email", existing_type=sa.String(), nullable=True)


def downgrade() -> None:
    connection = op.get_bind()
    rows = connection.execute(
        sa.text("SELECT id, username FROM users WHERE email IS NULL")
    ).mappings().all()
    for row in rows:
        fallback = f"{row['username'] or row['id'][:8]}@local.invalid"
        connection.execute(
            sa.text("UPDATE users SET email = :email WHERE id = :id"),
            {"email": fallback, "id": row["id"]},
        )
    with op.batch_alter_table("users") as batch_op:
        batch_op.alter_column("email", existing_type=sa.String(), nullable=False)
    op.drop_index("ix_users_username", table_name="users")
    op.drop_column("users", "username")
