"""Administrator-controlled public registration setting and registration defaults."""

from app.core import security
from app.core.security import create_access_token
from app.models import AuditTask, InstantAnalysis, Project, User


def _headers(user_id: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(user_id)}"}


async def test_admin_toggles_public_registration_and_registration_uses_defaults(
    rbac_client, rbac_sessions
):
    member_headers = _headers("member")
    assert (await rbac_client.get("/config/system-settings", headers=member_headers)).status_code == 403
    assert (
        await rbac_client.put(
            "/config/system-settings",
            json={"publicRegistrationEnabled": True},
            headers=member_headers,
        )
    ).status_code == 403

    disabled = await rbac_client.put(
        "/config/system-settings", json={"publicRegistrationEnabled": False}
    )
    assert disabled.status_code == 200 and disabled.json()["publicRegistrationEnabled"] is False
    assert disabled.json()["registrationApprovalRequired"] is False
    assert (await rbac_client.get("/config/defaults")).json()["publicRegistrationEnabled"] is False
    assert (
        await rbac_client.get("/config/defaults")
    ).json()["registrationApprovalRequired"] is False
    closed = await rbac_client.post(
        "/auth/register",
        json={"username": "closeduser", "password": "MemberPass1", "full_name": "Closed User"},
    )
    assert closed.status_code == 403

    enabled = await rbac_client.put(
        "/config/system-settings", json={"publicRegistrationEnabled": True}
    )
    assert enabled.status_code == 200 and enabled.json()["publicRegistrationEnabled"] is True
    assert (await rbac_client.get("/config/defaults")).json()["publicRegistrationEnabled"] is True

    registered = await rbac_client.post(
        "/auth/register",
        json={
            "username": "reguser",
            "email": "reg@example.org",
            "password": "MemberPass1",
            "full_name": "Registered User",
        },
    )
    assert registered.status_code == 200, registered.text
    created = registered.json()
    assert created["username"] == "reguser" and created["email"] == "reg@example.org"
    assert created["role"] == "member" and created["is_superuser"] is False
    assert created["is_active"] is True and created["must_change_password"] is False
    async with rbac_sessions() as db:
        row = await db.get(User, created["id"])
        assert security.verify_password("MemberPass1", row.hashed_password)

    duplicate_username = await rbac_client.post(
        "/auth/register",
        json={"username": "REGUSER", "password": "MemberPass1", "full_name": "Duplicate"},
    )
    assert duplicate_username.status_code == 400
    duplicate_email = await rbac_client.post(
        "/auth/register",
        json={
            "username": "otherreg",
            "email": "REG@example.org",
            "password": "MemberPass1",
            "full_name": "Duplicate",
        },
    )
    assert duplicate_email.status_code == 400

    second = await rbac_client.post(
        "/auth/register",
        json={"username": "noemail", "password": "MemberPass2", "full_name": "No Email"},
    )
    assert second.status_code == 200 and second.json()["email"] is None

    login = await rbac_client.post(
        "/auth/login", data={"username": "reguser", "password": "MemberPass1"}
    )
    assert login.status_code == 200, login.text
    assert login.json()["must_change_password"] is False


async def test_registration_approval_setting_permissions_defaults_and_partial_updates(
    rbac_client,
):
    member_headers = _headers("member")
    assert (
        await rbac_client.put(
            "/config/system-settings",
            json={"registrationApprovalRequired": True},
            headers=member_headers,
        )
    ).status_code == 403

    saved = await rbac_client.put(
        "/config/system-settings",
        json={
            "publicRegistrationEnabled": True,
            "registrationApprovalRequired": False,
        },
    )
    assert saved.status_code == 200, saved.text
    assert saved.json() == {
        "publicRegistrationEnabled": True,
        "registrationApprovalRequired": False,
    }

    approval_enabled = await rbac_client.put(
        "/config/system-settings", json={"registrationApprovalRequired": True}
    )
    assert approval_enabled.status_code == 200, approval_enabled.text
    assert approval_enabled.json() == {
        "publicRegistrationEnabled": True,
        "registrationApprovalRequired": True,
    }
    defaults = (await rbac_client.get("/config/defaults")).json()
    assert defaults["publicRegistrationEnabled"] is True
    assert defaults["registrationApprovalRequired"] is True

    registration_closed = await rbac_client.put(
        "/config/system-settings", json={"publicRegistrationEnabled": False}
    )
    assert registration_closed.status_code == 200, registration_closed.text
    assert registration_closed.json() == {
        "publicRegistrationEnabled": False,
        "registrationApprovalRequired": True,
    }


async def test_pending_registration_is_blocked_until_an_administrator_approves_it(
    rbac_client, rbac_sessions
):
    enabled = await rbac_client.put(
        "/config/system-settings",
        json={
            "publicRegistrationEnabled": True,
            "registrationApprovalRequired": True,
        },
    )
    assert enabled.status_code == 200, enabled.text

    registered = await rbac_client.post(
        "/auth/register",
        json={
            "username": "approvaluser",
            "email": "approval@example.org",
            "password": "MemberPass1",
            "full_name": "Approval User",
        },
    )
    assert registered.status_code == 200, registered.text
    created = registered.json()
    assert created["approval_status"] == "pending"
    assert created["is_active"] is True

    login = await rbac_client.post(
        "/auth/login", data={"username": "approvaluser", "password": "MemberPass1"}
    )
    assert login.status_code == 400
    assert login.json()["detail"] == "账号正在等待管理员审批，审批通过后方可登录"

    blocked = await rbac_client.get("/users/me", headers=_headers(created["id"]))
    assert blocked.status_code == 403
    assert blocked.json()["detail"] == "账号正在等待管理员审批，审批通过后方可登录"

    approved = await rbac_client.post(f"/users/{created['id']}/approve")
    assert approved.status_code == 200, approved.text
    assert approved.json()["approval_status"] == "approved"
    async with rbac_sessions() as db:
        assert (await db.get(User, created["id"])).approval_status == "approved"

    login = await rbac_client.post(
        "/auth/login", data={"username": "approvaluser", "password": "MemberPass1"}
    )
    assert login.status_code == 200, login.text
    assert login.json()["access_token"]


async def test_database_health_is_admin_only_and_global_while_personal_data_stays_available(
    rbac_client, rbac_sessions
):
    async with rbac_sessions() as db:
        db.add_all(
            [
                Project(id="member-project", name="Member", owner_id="member"),
                Project(id="owner-project", name="Owner", owner_id="owner"),
                AuditTask(
                    id="member-task",
                    project_id="member-project",
                    created_by="member",
                    task_type="repository",
                ),
                InstantAnalysis(user_id="owner", language="python"),
            ]
        )
        await db.commit()

    member_headers = _headers("member")
    assert (await rbac_client.get("/database/health", headers=member_headers)).status_code == 403

    health = await rbac_client.get("/database/health")
    assert health.status_code == 200, health.text
    assert health.json()["database_connected"] is True
    assert health.json()["status"] == "healthy"
    assert health.json()["total_records"] == 4

    stats = await rbac_client.get("/database/stats", headers=member_headers)
    assert stats.status_code == 200, stats.text
    assert stats.json()["total_projects"] == 1
    assert stats.json()["total_tasks"] == 1
    assert stats.json()["total_analyses"] == 0

    exported = await rbac_client.get("/database/export", headers=member_headers)
    assert exported.status_code == 200, exported.text
    assert [project["id"] for project in exported.json()["data"]["projects"]] == [
        "member-project"
    ]
