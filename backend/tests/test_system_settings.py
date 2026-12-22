"""Administrator-controlled public registration setting and registration defaults."""

from app.core import security
from app.core.security import create_access_token
from app.models import User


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
    assert (await rbac_client.get("/config/defaults")).json()["publicRegistrationEnabled"] is False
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
