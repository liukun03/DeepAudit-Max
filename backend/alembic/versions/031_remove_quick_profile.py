"""Remove the retired quick audit profile.

The quick Agent profile was removed; file-scan tasks now use the standard profile.

Revision ID: 031_remove_quick_profile
Revises: 030_finding_translations
"""

revision = "031_remove_quick_profile"
down_revision = "030_finding_translations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    from alembic import op

    op.execute("UPDATE agent_tasks SET audit_profile = 'standard' WHERE audit_profile = 'quick'")


def downgrade() -> None:
    pass