"""Deduplicate legacy memberships and enforce one row per project/user pair."""

import sqlalchemy as sa
from alembic import op

revision = "022_project_member_unique"
down_revision = "021_task_jobs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    rows = bind.execute(
        sa.text(
            "SELECT id, project_id, user_id FROM project_members "
            "ORDER BY COALESCE(created_at, joined_at), COALESCE(joined_at, created_at), id"
        )
    ).fetchall()
    seen: set[tuple[str, str]] = set()
    duplicates: list[str] = []
    for row_id, project_id, user_id in rows:
        key = (project_id, user_id)
        if key in seen:
            duplicates.append(row_id)
        else:
            seen.add(key)
    for row_id in duplicates:
        bind.execute(sa.text("DELETE FROM project_members WHERE id = :id"), {"id": row_id})
    op.create_index(
        "uq_project_members_project_user",
        "project_members",
        ["project_id", "user_id"],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index("uq_project_members_project_user", table_name="project_members")
