"""Split reviewed findings into verified, static_confirmed and needs_review.

Only tier_a_poc and tier_b_script confirmations stay verified. A static
confirmation (tier_c_static) gets its own status, and an inconclusive dynamic
run is left for a human to decide.
"""

from alembic import op

revision = "029_finding_needs_review_split"
down_revision = "028_task_job_resource_slots"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # A static confirmation was reviewed but carries no dynamic proof: it is its own tier.
    op.execute(
        "UPDATE agent_findings SET status = 'static_confirmed', is_verified = false "
        "WHERE status = 'verified' AND verification_tier = 'tier_c_static'"
    )
    # A finding that carries a verification tier but was never confirmed was inconclusive.
    op.execute(
        "UPDATE agent_findings SET status = 'needs_review' "
        "WHERE status = 'new' AND is_verified = false "
        "AND verification_tier IN ('tier_a_poc', 'tier_b_script', 'tier_c_static')"
    )


def downgrade() -> None:
    op.execute(
        "UPDATE agent_findings SET status = 'verified', is_verified = true "
        "WHERE status = 'static_confirmed' AND verification_tier = 'tier_c_static'"
    )
    op.execute(
        "UPDATE agent_findings SET status = 'new' "
        "WHERE status = 'needs_review' AND is_verified = false "
        "AND verification_tier IN ('tier_a_poc', 'tier_b_script', 'tier_c_static')"
    )
