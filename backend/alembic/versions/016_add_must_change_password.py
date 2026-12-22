"""Track accounts that must change their initial default password."""

import sqlalchemy as sa
from alembic import op

from app.core.security import verify_password
from app.schemas.user import DEFAULT_INITIAL_PASSWORD

revision = "016_add_must_change_password"
down_revision = "015_add_username_optional_email"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "must_change_password",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    connection = op.get_bind()
    rows = connection.execute(
        sa.text("SELECT id, hashed_password FROM users")
    ).mappings().all()
    for row in rows:
        try:
            if verify_password(DEFAULT_INITIAL_PASSWORD, row["hashed_password"]):
                connection.execute(
                    sa.text(
                        "UPDATE users SET must_change_password = :value WHERE id = :id"
                    ),
                    {"value": True, "id": row["id"]},
                )
        except Exception:
            continue


def downgrade() -> None:
    op.drop_column("users", "must_change_password")
