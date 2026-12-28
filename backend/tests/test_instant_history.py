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
            update(User)
            .where(User.id == "member")
            .values(username="memberu", full_name="Member Name")
        )
        await db.execute(
            update(User).where(User.id == "owner").values(username="owneru", full_name="Owner Name")
        )
        await db.execute(
            update(User)
            .where(User.id == "system_admin")
            .values(username="adminu", full_name="Admin Name")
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

    admin_all = await rbac_client.get("/scan/instant/history", headers=_headers("system_admin"))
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
    assert admin_pdf.headers["content-disposition"] == (
        'attachment; filename="instant-analysis-java_20260103-000000_zh-CN.pdf"'
    )
    member_pdf = await rbac_client.get(
        "/scan/instant/history/owner-record/report/pdf", headers=_headers("member")
    )
    assert member_pdf.status_code == 404


async def test_instant_history_paginates_with_global_sequence_and_queue_counts(
    rbac_sessions, rbac_client
):
    async with rbac_sessions() as db:
        db.add_all(
            [
                InstantAnalysis(
                    id=f"member-{index:02d}",
                    user_id="member",
                    language="python",
                    analysis_result="{}",
                    status=(
                        "analyzing" if index == 11 else "queued" if index == 10 else "completed"
                    ),
                    created_at=datetime(2026, 1, index + 1, tzinfo=UTC),
                )
                for index in range(12)
            ]
        )
        await db.commit()

    first_page = await rbac_client.get(
        "/scan/instant/history",
        params={"skip": 0, "limit": 10},
        headers=_headers("member"),
    )
    assert first_page.status_code == 200
    assert first_page.headers["x-total-count"] == "12"
    assert first_page.headers["x-analyzing-count"] == "1"
    assert first_page.headers["x-queued-count"] == "1"
    assert [row["sequence"] for row in first_page.json()] == list(range(1, 11))

    second_page = await rbac_client.get(
        "/scan/instant/history",
        params={"skip": 10, "limit": 10},
        headers=_headers("member"),
    )
    assert second_page.status_code == 200
    assert second_page.headers["x-total-count"] == "12"
    assert [row["id"] for row in second_page.json()] == ["member-01", "member-00"]
    assert [row["sequence"] for row in second_page.json()] == [11, 12]


async def test_instant_history_only_deletes_eligible_records(rbac_sessions, rbac_client):
    async with rbac_sessions() as db:
        db.add_all(
            [
                InstantAnalysis(
                    id="analyzing",
                    user_id="member",
                    language="python",
                    analysis_result="{}",
                    status="analyzing",
                ),
                InstantAnalysis(
                    id="queued",
                    user_id="member",
                    language="go",
                    analysis_result="{}",
                    status="queued",
                ),
                InstantAnalysis(
                    id="completed",
                    user_id="member",
                    language="java",
                    analysis_result="{}",
                    status="completed",
                ),
                InstantAnalysis(
                    id="failed",
                    user_id="member",
                    language="rust",
                    analysis_result="{}",
                    status="failed",
                ),
                InstantAnalysis(
                    id="cancelled",
                    user_id="member",
                    language="ruby",
                    analysis_result="{}",
                    status="cancelled",
                ),
                InstantAnalysis(
                    id="paused",
                    user_id="member",
                    language="php",
                    analysis_result="{}",
                    status="paused",
                ),
            ]
        )
        await db.commit()

    blocked = await rbac_client.delete(
        "/scan/instant/history/analyzing", headers=_headers("member")
    )
    assert blocked.status_code == 409
    assert blocked.json()["detail"] == "仅已完成、已停止或已暂停的分析任务可以删除"

    blocked_queued = await rbac_client.delete(
        "/scan/instant/history/queued", headers=_headers("member")
    )
    assert blocked_queued.status_code == 409
    assert blocked_queued.json()["detail"] == "仅已完成、已停止或已暂停的分析任务可以删除"

    blocked_failed = await rbac_client.delete(
        "/scan/instant/history/failed", headers=_headers("member")
    )
    assert blocked_failed.status_code == 409
    assert blocked_failed.json()["detail"] == "仅已完成、已停止或已暂停的分析任务可以删除"

    blocked_clear = await rbac_client.delete("/scan/instant/history", headers=_headers("member"))
    assert blocked_clear.status_code == 409
    assert (
        "仅当分析记录均为已完成、已停止或已暂停状态时才可清空历史" in blocked_clear.json()["detail"]
    )

    history = await rbac_client.get("/scan/instant/history", headers=_headers("member"))
    rows = history.json()
    assert history.headers["x-non-deletable-count"] == "3"
    assert {row["id"] for row in rows} == {
        "analyzing",
        "queued",
        "completed",
        "failed",
        "cancelled",
        "paused",
    }
    assert next(row for row in rows if row["id"] == "analyzing")["status"] == "analyzing"

    stopped = await rbac_client.post(
        "/scan/instant/history/analyzing/cancel", headers=_headers("member")
    )
    assert stopped.status_code == 200
    assert stopped.json()["status"] == "cancelled"

    deleted_analyzing = await rbac_client.delete(
        "/scan/instant/history/analyzing", headers=_headers("member")
    )
    assert deleted_analyzing.status_code == 200

    stopped_queued = await rbac_client.post(
        "/scan/instant/history/queued/cancel", headers=_headers("member")
    )
    assert stopped_queued.status_code == 200
    assert stopped_queued.json()["status"] == "cancelled"

    deleted_queued = await rbac_client.delete(
        "/scan/instant/history/queued", headers=_headers("member")
    )
    assert deleted_queued.status_code == 200

    for record_id in ("completed", "cancelled", "paused"):
        deleted = await rbac_client.delete(
            f"/scan/instant/history/{record_id}", headers=_headers("member")
        )
        assert deleted.status_code == 200, deleted.text

    history = await rbac_client.get("/scan/instant/history", headers=_headers("member"))
    assert [row["id"] for row in history.json()] == ["failed"]
    assert history.headers["x-non-deletable-count"] == "1"

    blocked_clear_failed = await rbac_client.delete(
        "/scan/instant/history", headers=_headers("member")
    )
    assert blocked_clear_failed.status_code == 409
    assert (
        "仅当分析记录均为已完成、已停止或已暂停状态时才可清空历史"
        in blocked_clear_failed.json()["detail"]
    )

    async with rbac_sessions() as db:
        failed = await db.get(InstantAnalysis, "failed")
        assert failed is not None
        await db.delete(failed)
        db.add(
            InstantAnalysis(
                id="clear-completed",
                user_id="member",
                language="java",
                analysis_result="{}",
                status="completed",
            )
        )
        await db.commit()

    cleared = await rbac_client.delete("/scan/instant/history", headers=_headers("member"))
    assert cleared.status_code == 200
    history = await rbac_client.get("/scan/instant/history", headers=_headers("member"))
    assert history.json() == []
