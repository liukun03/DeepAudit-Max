"""Store 63-bit worker instance identifiers in task runs."""

import sqlalchemy as sa
from alembic import op

revision = "027_worker_instance_bigint"
down_revision = "026_drop_legacy_audit_tables"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("agent_task_runs") as batch_op:
        batch_op.alter_column(
            "worker_instance",
            existing_type=sa.Integer(),
            type_=sa.BigInteger(),
            existing_nullable=True,
        )


def downgrade() -> None:
    with op.batch_alter_table("agent_task_runs") as batch_op:
        batch_op.alter_column(
            "worker_instance",
            existing_type=sa.BigInteger(),
            type_=sa.Integer(),
            existing_nullable=True,
        )
