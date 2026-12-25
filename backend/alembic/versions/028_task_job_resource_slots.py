"""Add per-resource concurrency slots to durable task jobs."""

import json

import sqlalchemy as sa

from alembic import op

revision = "028_task_job_resource_slots"
down_revision = "027_worker_instance_bigint"
branch_labels = None
depends_on = None

_INDEX_NAME = "uq_task_jobs_running_resource_slot"


def _decode_payload(value: object) -> dict:
    if isinstance(value, dict):
        return value
    if isinstance(value, str):
        try:
            decoded = json.loads(value)
        except (TypeError, ValueError):
            return {}
        return decoded if isinstance(decoded, dict) else {}
    return {}


def _backfill_active_instant_jobs(bind) -> None:
    task_jobs = sa.table(
        "task_jobs",
        sa.column("id", sa.String),
        sa.column("kind", sa.String),
        sa.column("status", sa.String),
        sa.column("payload", sa.JSON),
        sa.column("task_id", sa.String),
        sa.column("created_at", sa.DateTime(timezone=True)),
    )
    instant_analyses = sa.table(
        "instant_analyses",
        sa.column("id", sa.String),
        sa.column("user_id", sa.String),
        sa.column("llm_config_id", sa.String),
    )
    rows = bind.execute(
        sa.select(
            task_jobs.c.id,
            task_jobs.c.status,
            task_jobs.c.payload,
            instant_analyses.c.user_id,
            instant_analyses.c.llm_config_id,
        )
        .select_from(
            task_jobs.outerjoin(instant_analyses, task_jobs.c.task_id == instant_analyses.c.id)
        )
        .where(
            task_jobs.c.kind == "instant_analysis",
            task_jobs.c.status.in_(("queued", "running")),
        )
        .order_by(task_jobs.c.created_at, task_jobs.c.id)
    ).all()

    running_slots: dict[str, int] = {}
    updates: list[dict[str, object]] = []
    for row in rows:
        payload = _decode_payload(row.payload)
        user_id = payload.get("user_id") or row.user_id or "anonymous"
        llm_config_id = payload.get("llm_config_id") or row.llm_config_id
        resource_key = f"instant_analysis:{user_id}:{llm_config_id or 'legacy'}"
        slot: int | None = None
        if row.status == "running":
            slot = running_slots.get(resource_key, 0) + 1
            running_slots[resource_key] = slot
        updates.append({"id": row.id, "resource_key": resource_key, "resource_slot": slot})

    if updates:
        bind.execute(
            sa.text(
                "UPDATE task_jobs "
                "SET resource_key = :resource_key, resource_slot = :resource_slot "
                "WHERE id = :id"
            ),
            updates,
        )


def upgrade() -> None:
    with op.batch_alter_table("task_jobs") as batch_op:
        batch_op.add_column(sa.Column("resource_key", sa.String(length=255), nullable=True))
        batch_op.add_column(sa.Column("resource_slot", sa.Integer(), nullable=True))
    _backfill_active_instant_jobs(op.get_bind())
    op.create_index(
        _INDEX_NAME,
        "task_jobs",
        ["resource_key", "resource_slot"],
        unique=True,
        postgresql_where=sa.text("status = 'running'"),
        sqlite_where=sa.text("status = 'running'"),
    )


def downgrade() -> None:
    op.drop_index(_INDEX_NAME, table_name="task_jobs")
    with op.batch_alter_table("task_jobs") as batch_op:
        batch_op.drop_column("resource_slot")
        batch_op.drop_column("resource_key")
