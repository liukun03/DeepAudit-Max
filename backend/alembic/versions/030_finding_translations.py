"""Store cached machine translations of findings.

Finding text is written by the audit agents in English and is immutable once
saved, so translations can be cached alongside the finding and invalidated by
comparing a hash of the translatable source fields.
"""

revision = "030_finding_translations"
down_revision = "029_finding_needs_review_split"
branch_labels = None
depends_on = None


def upgrade() -> None:
    import sqlalchemy as sa
    from alembic import op

    op.add_column("agent_findings", sa.Column("translations", sa.JSON(), nullable=True))


def downgrade() -> None:
    from alembic import op

    op.drop_column("agent_findings", "translations")