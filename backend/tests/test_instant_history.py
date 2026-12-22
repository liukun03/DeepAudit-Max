"""Scope, sequence and attribution rules for instant analysis history."""

from datetime import UTC, datetime

from sqlalchemy import update

# isort: split
from app.core.security import create_access_token
from app.models import InstantAnalysis, User
from app.services.report_generator import ReportGenerator


def _headers(user_id: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(user_id)}"}


async def test_instant_history_scopes_sequence_and_attribution(
    rbac_sessions, rbac_client, monkeypatch
):
    async with rbac_sessions() as db:
        await db.execute(
            update(User).where(User.id == "member").values(
                username="memberu", full_name="Member Name"
            )
        )
        await db.execute(
            update(User).where(User.id == "owner").values(
                username="owneru", full_name="Owner Name"
            )
        )
        await db.execute(
            update(User).where(User.id == "system_admin").values(
                username="adminu", full_name="Admin Name"
            )
        )
        db.add_all(
            [
                InstantAnalysis(
                    id="member-old",
                    user_id="member",
                    language="python",
                    analysis_result="{}",
                    created_at=datetime(2026, 1, 1, tzinfo=UTC),
                ),
                InstantAnalysis(
                    id="member-new",
                    user_id="member",
                    language="go",
                    analysis_result="{}",
                    created_at=datetime(2026, 1, 2, tzinfo=UTC),
                ),
                InstantAnalysis(
                    id="owner-record",
                    user_id="owner",
                    language="java",
                    analysis_result="{}",
                    created_at=datetime(2026, 1, 3, tzinfo=UTC),
                ),
            ]
        )
        await db.commit()

    member_history = await rbac_client.get("/scan/instant/history", headers=_headers("member"))
    assert member_history.status_code == 200
    rows = member_history.json()
    assert [row["id"] for row in rows] == ["member-new", "member-old"]
    assert [row["sequence"] for row in rows] == [1, 2]
    assert all(
        row["user_id"] == "member"
        and row["username"] == "memberu"
        and row["full_name"] == "Member Name"
        for row in rows
    )

    # Members cannot widen their scope to other users.
    forced = await rbac_client.get(
        "/scan/instant/history", params={"scope": "all"}, headers=_headers("member")
    )
    assert [row["id"] for row in forced.json()] == ["member-new", "member-old"]

    admin_all = await rbac_client.get(
        "/scan/instant/history", headers=_headers("system_admin")
    )
    assert admin_all.status_code == 200
    all_rows = admin_all.json()
    assert [row["id"] for row in all_rows] == ["owner-record", "member-new", "member-old"]
    assert [row["sequence"] for row in all_rows] == [1, 2, 3]
    assert all_rows[0]["username"] == "owneru" and all_rows[0]["full_name"] == "Owner Name"
    assert all_rows[1]["username"] == "memberu"

    admin_mine = await rbac_client.get(
        "/scan/instant/history",
        params={"scope": "mine"},
        headers=_headers("system_admin"),
    )
    assert admin_mine.json() == []

    monkeypatch.setattr(
        ReportGenerator,
        "generate_instant_report",
        classmethod(lambda cls, *args, **kwargs: b"%PDF-1.4\n"),
    )
    admin_pdf = await rbac_client.get(
        "/scan/instant/history/owner-record/report/pdf", headers=_headers("system_admin")
    )
    assert admin_pdf.status_code == 200
    member_pdf = await rbac_client.get(
        "/scan/instant/history/owner-record/report/pdf", headers=_headers("member")
    )
    assert member_pdf.status_code == 404
