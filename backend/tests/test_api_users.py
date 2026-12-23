"""User management, session revocation and upgrade behavior through the real auth dependency."""

from unittest.mock import AsyncMock, Mock

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select, update

# isort: split
from app.api.v1.endpoints import ssh_keys, users
from app.core import security
from app.core.permissions import is_system_admin, resolve_system_role
from app.db import init_db as bootstrap
from app.models import (
    AgentTask,
    AuditIssue,
    AuditRule,
    AuditRuleSet,
    AuditTask,
    InstantAnalysis,
    LLMConfigProfile,
    Project,
    ProjectMember,
    PromptTemplate,
    User,
    UserConfig,
)
from app.schemas.user import UserCreate, UserUpdate
from app.services import zip_storage

CREATE = {"email": " New@Example.org ", "password": "secret", "full_name": "New user"}


def _auth(user_id, version=0):
    return {
        "Authorization": f"Bearer {security.create_access_token(user_id, token_version=version)}"
    }


def test_role_resolution_and_legacy_flag_cannot_authorize():
    assert not is_system_admin(User(role="member", is_superuser=True))
    assert is_system_admin(User(role="admin", is_superuser=False))
    assert resolve_system_role(None, None, fallback_role="admin") == ("admin", True)
    assert resolve_system_role(None, None, fallback_role="other") == ("member", False)
    with pytest.raises(HTTPException) as error:
        resolve_system_role("owner", False)
    assert (error.value.status_code, error.value.detail) == (400, "无效的用户角色")


@pytest.mark.parametrize("password", ["", " " * 8, "a" * 73, "密" * 25])
def test_password_limits_are_in_bytes(password):
    with pytest.raises(ValidationError):
        UserCreate(**{**CREATE, "password": password})
    with pytest.raises(ValidationError):
        UserUpdate(password=password)


def test_password_length_compatibility():
    with pytest.raises(ValidationError):
        UserCreate(**{**CREATE, "password": " 12345 "})
    assert UserCreate(**{**CREATE, "password": "密" * 24}).password == "密" * 24
    assert UserUpdate(password="last").password == "last"
    assert UserUpdate(password="密" * 24).password == "密" * 24
    assert all(value is None for value in UserUpdate().model_dump().values())


@pytest.mark.parametrize(
    ("values", "role"),
    [
        ({}, "member"),
        ({"role": "admin"}, "admin"),
        ({"is_superuser": True}, "admin"),
        ({"role": "member", "is_superuser": False, "is_active": False}, "member"),
    ],
)
async def test_create_and_update_sync_role_flags(rbac_client, rbac_sessions, values, role):
    response = await rbac_client.post("/users/", json={**CREATE, **values})
    assert response.status_code == 200, response.text
    user = response.json()
    assert user["email"] == "New@example.org"
    assert user["is_active"] is values.get("is_active", True)
    assert (user["role"], user["is_superuser"]) == (role, role == "admin")
    assert "hashed_password" not in user and "token_version" not in user
    url = f"/users/{user['id']}"
    for body, expected in [
        ({"role": "admin"}, "admin"),
        ({"full_name": "changed"}, "admin"),
        ({"role": None, "is_superuser": None}, "admin"),
        ({"is_superuser": False}, "member"),
        ({"is_superuser": True}, "admin"),
        ({"role": "member"}, "member"),
    ]:
        saved = await rbac_client.put(url, json=body)
        assert saved.status_code == 200, saved.text
        assert (saved.json()["role"], saved.json()["is_superuser"]) == (
            expected,
            expected == "admin",
        )
    async with rbac_sessions() as db:
        row = await db.get(User, user["id"])
        assert row.role == "member" and row.is_superuser is False
        assert row.is_active is values.get("is_active", True)


@pytest.mark.parametrize(
    ("values", "status"),
    [
        ({"role": "member", "is_superuser": True}, 400),
        ({"role": "admin", "is_superuser": False}, 400),
        ({"role": "viewer"}, 422),
    ],
)
async def test_bad_roles_rejected_on_both_routes(rbac_client, values, status):
    for response in (
        await rbac_client.post("/users/", json={**CREATE, **values}),
        await rbac_client.put("/users/member", json=values),
    ):
        assert response.status_code == status
        if status == 400:
            assert response.json()["detail"] == "role 与 is_superuser 冲突，请保持一致"
    assert (await rbac_client.get("/users/member")).json()["role"] == "member"


async def test_email_uniqueness_search_and_filters(rbac_client):
    duplicate = {"email": "OWNER@example.org"}
    assert (await rbac_client.post("/users/", json={**CREATE, **duplicate})).status_code == 400
    assert (await rbac_client.put("/users/member", json=duplicate)).status_code == 400
    assert (
        await rbac_client.put("/users/me", json=duplicate, headers=_auth("member"))
    ).status_code == 400
    response = await rbac_client.put("/users/owner", json={**duplicate, "full_name": r"Team_A\75%"})
    assert response.status_code == 200 and response.json()["email"] == duplicate["email"]
    for term in ("%", "_", "\\", "team_a"):
        found = await rbac_client.get("/users/", params={"search": term, "role": "member"})
        assert found.json()["total"] == 1
        assert [item["id"] for item in found.json()["users"]] == ["owner"]
    assert (await rbac_client.get("/users/?role=viewer")).status_code == 400
    assert (await rbac_client.get("/users/?is_active=false")).json()["total"] == 1
    assert (await rbac_client.get("/users/?role=admin")).json()["total"] == 1


async def test_pending_approval_filters_and_admin_approval(rbac_client, rbac_sessions):
    async with rbac_sessions() as db:
        db.add(
            User(
                id="pending",
                username="pending",
                email="pending@example.org",
                full_name="Pending User",
                hashed_password="unused",
                role="member",
                is_active=True,
                approval_status="pending",
            )
        )
        await db.commit()

    pending_list = await rbac_client.get("/users/", params={"approval_status": "pending"})
    assert pending_list.status_code == 200, pending_list.text
    assert pending_list.json()["total"] == 1
    assert [item["id"] for item in pending_list.json()["users"]] == ["pending"]

    invalid = await rbac_client.get("/users/", params={"approval_status": "unknown"})
    assert invalid.status_code == 400
    assert invalid.json()["detail"] == "无效的审批状态"

    denied = await rbac_client.post(
        "/users/pending/approve", headers=_auth("member")
    )
    assert denied.status_code == 403
    assert (await rbac_client.get("/users/pending")).json()["approval_status"] == "pending"

    approved = await rbac_client.post("/users/pending/approve")
    assert approved.status_code == 200, approved.text
    assert approved.json()["approval_status"] == "approved"
    assert (await rbac_client.post("/users/pending/approve")).status_code == 200
    async with rbac_sessions() as db:
        assert (await db.get(User, "pending")).approval_status == "approved"

    assert (
        await rbac_client.get("/users/", params={"approval_status": "pending"})
    ).json()["total"] == 0
    approved_list = await rbac_client.get(
        "/users/", params={"approval_status": "approved", "search": "pending@example.org"}
    )
    assert [item["id"] for item in approved_list.json()["users"]] == ["pending"]


async def test_members_cannot_manage_accounts_or_edit_their_own_privileges(rbac_client):
    auth = _auth("member")
    for method, url, body in [
        ("GET", "/users/", None),
        ("POST", "/users/", CREATE),
        ("GET", "/users/owner", None),
        ("PUT", "/users/member", {"is_superuser": True}),
        ("POST", "/users/owner/toggle-status", None),
        ("DELETE", "/users/owner", None),
    ]:
        response = await rbac_client.request(method, url, headers=auth, json=body)
        assert response.status_code == 403, url
    assert (await rbac_client.get("/users/member", headers=auth)).status_code == 200
    saved = await rbac_client.put(
        "/users/me", json={"role": "admin", "is_superuser": True, "is_active": False}, headers=auth
    )
    assert saved.status_code == 200
    assert saved.json()["role"] == "member" and not saved.json()["is_superuser"]
    assert saved.json()["is_active"] is True
    denied = await rbac_client.get("/users/me", headers=_auth("inactive"))
    assert denied.status_code == 403 and denied.json()["detail"] == "用户已被禁用"


async def test_admin_cannot_remove_own_access_even_with_another_admin(rbac_client):
    assert (await rbac_client.put("/users/owner", json={"role": "admin"})).is_success
    url = "/users/system_admin"
    for changes, reason in [
        ({"is_active": False}, "不能禁用自己的账户"),
        ({"role": "member"}, "不能降级自己的管理员权限"),
        ({"is_superuser": False}, "不能降级自己的管理员权限"),
    ]:
        denied = await rbac_client.put(url, json=changes)
        assert denied.status_code == 400 and denied.json()["detail"] == reason
    assert (await rbac_client.post(url + "/toggle-status")).status_code == 400
    assert (await rbac_client.delete(url)).status_code == 400
    assert (await rbac_client.get(url)).json()["role"] == "admin"


@pytest.mark.parametrize("demotion", [{"role": "member"}, {"is_superuser": False}])
async def test_admin_demotion_revokes_owner_public_model_configs(
    rbac_client, rbac_sessions, demotion
):
    promoted = await rbac_client.put("/users/owner", json={"role": "admin"})
    assert promoted.status_code == 200, promoted.text
    async with rbac_sessions() as db:
        profile = LLMConfigProfile(
            owner_id="owner",
            name="Public model",
            llm_config="{}",
            is_public=True,
        )
        db.add(profile)
        await db.commit()
        profile_id = profile.id

    demoted = await rbac_client.put("/users/owner", json=demotion)
    assert demoted.status_code == 200, demoted.text
    assert demoted.json()["role"] == "member"
    assert demoted.json()["is_superuser"] is False
    async with rbac_sessions() as db:
        assert (await db.get(LLMConfigProfile, profile_id)).is_public is False


async def test_last_active_admin_protected_against_an_already_authorized_request(rbac_sessions):
    # Simulate an actor who passed the dependency just before their own account was disabled.
    async with rbac_sessions() as db:
        await db.execute(
            update(User).where(User.id == "inactive").values(role="admin", is_superuser=True)
        )
        await db.commit()
    actor = User(id="inactive", role="admin", is_active=True, is_superuser=True)
    for handler, kwargs in [
        (users.update_user, {"user_in": UserUpdate(is_active=False)}),
        (users.update_user, {"user_in": UserUpdate(is_superuser=False)}),
        (users.toggle_user_status, {}),
        (users.delete_user, {}),
    ]:
        async with rbac_sessions() as db:
            with pytest.raises(HTTPException) as error:
                await handler("system_admin", db=db, current_user=actor, **kwargs)
            assert error.value.status_code == 400
            assert error.value.detail == "不能禁用或降级系统中最后一个活跃管理员"
    async with rbac_sessions() as db:
        admin = await db.get(User, "system_admin")
        assert admin.is_active and admin.role == "admin" and admin.token_version == 0


async def test_revocation_once_per_update_and_no_revival_after_enable(rbac_client, rbac_sessions):
    url = "/users/member"
    for body, version in [
        ({"role": "admin"}, 0),
        ({"role": "member"}, 1),
        ({"is_active": False}, 2),
        ({"is_active": False}, 2),
        ({"is_active": True, "is_superuser": True}, 2),
        ({"password": "changed", "is_active": False, "role": "member"}, 3),
        (None, 3),
        (None, 4),
        (None, 4),
    ]:
        response = (
            await rbac_client.post(url + "/toggle-status")
            if body is None
            else await rbac_client.put(url, json=body)
        )
        assert response.status_code == 200
        async with rbac_sessions() as db:
            assert (await db.get(User, "member")).token_version == version
        if version:
            assert (
                await rbac_client.get("/users/me", headers=_auth("member", version - 1))
            ).status_code == 401
    assert (await rbac_client.get("/users/me", headers=_auth("member", 4))).is_success


async def test_known_hosts_is_system_admin_only(rbac_client, monkeypatch):
    clear = Mock(return_value=True)
    monkeypatch.setattr(ssh_keys, "clear_known_hosts", clear)
    for user_id in ("member", "admin"):
        assert (
            await rbac_client.delete("/ssh-keys/known-hosts", headers=_auth(user_id))
        ).status_code == 403
    clear.assert_not_called()
    assert (await rbac_client.delete("/ssh-keys/known-hosts")).json()["success"]
    clear.assert_called_once_with()


async def test_reconciliation_before_bootstrap_is_idempotent(rbac_sessions, caplog):
    async with rbac_sessions() as db:
        for name, role, legacy in [
            ("system_admin", "admin", False),
            ("member", "member", True),
            ("owner", "legacy", False),
            ("viewer", None, False),
            ("outsider", None, True),
            ("admin", "admin", None),
        ]:
            await db.execute(
                update(User).where(User.id == name).values(role=role, is_superuser=legacy)
            )
        await db.commit()
        for _ in range(2):
            await bootstrap.reconcile_user_roles(db)
            await bootstrap.ensure_admin(db)
        rows = (await db.scalars(select(User))).all()
        assert len(rows) == 7
        for row in rows:
            admin = row.id in {"member", "outsider"}
            assert row.is_superuser is admin
            assert row.role == ("admin" if admin else "member")
            assert row.token_version == int(row.id in {"admin", "system_admin"})
        assert caplog.text.count("已降级") == 2


async def test_role_reconciliation_revokes_public_configs_for_demoted_admins(rbac_sessions):
    async with rbac_sessions() as db:
        await db.execute(
            update(User).where(User.id == "system_admin").values(
                role="admin", is_superuser=False
            )
        )
        await db.execute(
            update(User).where(User.id == "admin").values(role="admin", is_superuser=None)
        )
        db.add_all(
            [
                LLMConfigProfile(
                    owner_id="system_admin",
                    name="System public",
                    llm_config="{}",
                    is_public=True,
                ),
                LLMConfigProfile(
                    owner_id="admin",
                    name="Legacy public",
                    llm_config="{}",
                    is_public=True,
                ),
            ]
        )
        await db.commit()

        await bootstrap.reconcile_user_roles(db)
        visibility = {
            profile.owner_id: profile.is_public
            for profile in (await db.scalars(select(LLMConfigProfile))).all()
        }
        assert visibility == {"system_admin": False, "admin": False}
        assert (await db.get(User, "system_admin")).role == "member"
        assert (await db.get(User, "admin")).role == "member"


async def test_legacy_password_retired_for_renamed_admin_with_mismatched_flag(rbac_sessions):
    async with rbac_sessions() as db:
        user = await db.get(User, "system_admin")
        user.is_superuser = False
        user.hashed_password = security.get_password_hash(bootstrap.LEGACY_DEMO_PASSWORD)
        await db.commit()
        await bootstrap.disable_legacy_credentials(db)
        await db.refresh(user)
        assert not user.is_active
        assert user.token_version == 1
        assert not security.verify_password(bootstrap.LEGACY_DEMO_PASSWORD, user.hashed_password)


@pytest.mark.parametrize("kind", ["project", "audit", "agent"])
async def test_each_kind_of_owned_work_blocks_deletion(rbac_client, rbac_sessions, kind):
    async with rbac_sessions() as db:
        db.add(
            Project(
                id="p",
                name="P",
                owner_id="owner" if kind == "project" else "member",
                is_active=False,
            )
        )
        await db.flush()
        if kind == "audit":
            db.add(AuditTask(project_id="p", created_by="owner", task_type="repository"))
        if kind == "agent":
            db.add(AgentTask(project_id="p", created_by="owner"))
        await db.commit()
    response = await rbac_client.delete("/users/owner")
    assert response.status_code == 409
    assert (
        response.json()["detail"]
        == "该用户仍有关联的项目或审计任务，建议改为禁用账户，或指定转移目标用户后再删除"
    )
    assert (await rbac_client.get("/users/owner")).is_success


@pytest.fixture
async def owned_work(rbac_sessions, tmp_path):
    async with rbac_sessions() as db:
        db.add_all(
            [
                Project(id="p", name="P", owner_id="owner", source_type="zip"),
                Project(id="trash", name="Trash", owner_id="owner", is_active=False),
                Project(id="other", name="Other", owner_id="outsider"),
                UserConfig(user_id="owner"),
                InstantAnalysis(user_id="owner", language="python"),
                PromptTemplate(id="custom", name="Custom", created_by="owner"),
                PromptTemplate(id="builtin", name="Builtin", created_by="owner", is_system=True),
                AuditRuleSet(id="custom", name="Custom", created_by="owner"),
                AuditRuleSet(id="builtin", name="Builtin", created_by="owner", is_system=True),
            ]
        )
        await db.flush()
        db.add_all(
            [
                AuditRule(category="style", rule_set_id="custom", rule_code="C", name="Custom"),
                AuditRule(category="style", rule_set_id="builtin", rule_code="S", name="Builtin"),
                ProjectMember(project_id="p", user_id="member"),
                ProjectMember(project_id="trash", user_id="member"),
                ProjectMember(project_id="other", user_id="owner"),
                ProjectMember(project_id="other", user_id="member"),
                ProjectMember(project_id="p", user_id="viewer", role="viewer"),
                AuditTask(id="audit", project_id="p", created_by="owner", task_type="zip_upload"),
                AgentTask(id="agent", project_id="other", created_by="owner"),
            ]
        )
        await db.flush()
        db.add(
            AuditIssue(
                id="issue",
                task_id="audit",
                resolved_by="owner",
                issue_type="bug",
                file_path="app.py",
                severity="low",
            )
        )
        await db.commit()

    source = tmp_path / "source.zip"
    source.write_bytes(b"archive")
    return await zip_storage.save_project_zip("p", str(source), source.name, owner_id="owner")


async def test_transfer_and_delete_keeps_shared_data(rbac_client, rbac_sessions, owned_work):
    for target, status in [("owner", 400), ("absent", 404), ("inactive", 400)]:
        response = await rbac_client.delete("/users/owner", params={"reassign_to": target})
        assert response.status_code == status
        assert await zip_storage.get_project_zip_meta("p", "owner") == owned_work
    response = await rbac_client.delete("/users/owner?reassign_to=member")
    assert response.status_code == 200, response.text
    assert await zip_storage.get_project_zip_meta("p", "owner") is None
    assert await zip_storage.get_project_zip_meta("p", "member") == {
        **owned_work,
        "owner_id": "member",
    }
    async with zip_storage.open_project_zip("p", "member") as archive:
        assert archive.read() == b"archive"
    async with rbac_sessions() as db:
        assert await db.get(User, "owner") is None
        assert (await db.get(Project, "p")).owner_id == "member"
        assert (await db.get(Project, "trash")).owner_id == "member"
        assert (await db.get(Project, "other")).owner_id == "outsider"
        assert (await db.get(AuditTask, "audit")).created_by == "member"
        assert (await db.get(AgentTask, "agent")).created_by == "member"
        assert (await db.get(AuditIssue, "issue")).resolved_by is None
        memberships = await db.execute(select(ProjectMember.project_id, ProjectMember.user_id))
        assert sorted(memberships.all()) == [("other", "member"), ("p", "viewer")]
        for model in (UserConfig, InstantAnalysis):
            assert await db.scalar(select(model.id)) is None
        for model in (AuditRuleSet, PromptTemplate):
            assert await db.get(model, "custom") is None
            assert (await db.get(model, "builtin")).created_by is None
        assert (await db.scalars(select(AuditRule.rule_code))).all() == ["S"]


async def test_transfer_rejects_a_pending_approval_target(
    rbac_client, rbac_sessions, owned_work
):
    async with rbac_sessions() as db:
        db.add(
            User(
                id="pending",
                username="pending",
                email="pending@example.org",
                full_name="Pending User",
                hashed_password="unused",
                role="member",
                is_active=True,
                approval_status="pending",
            )
        )
        await db.commit()

    response = await rbac_client.delete(
        "/users/owner", params={"reassign_to": "pending"}
    )
    assert response.status_code == 400
    assert response.json()["detail"] == "转移目标用户尚未审批通过"
    assert (await rbac_client.get("/users/owner")).is_success


async def test_commit_failure_restores_zip_owner(owned_work, rbac_sessions, monkeypatch):
    async with rbac_sessions() as db:
        actor = await db.get(User, "system_admin")
        monkeypatch.setattr(db, "commit", AsyncMock(side_effect=RuntimeError("commit failed")))
        with pytest.raises(RuntimeError, match="commit failed"):
            await users.delete_user("owner", db, actor, reassign_to="member")
    assert await zip_storage.get_project_zip_meta("p", "owner") == owned_work
    assert await zip_storage.get_project_zip_meta("p", "member") is None
    async with rbac_sessions() as db:
        assert (await db.get(Project, "p")).owner_id == "owner"
        assert await db.get(User, "owner") is not None


async def test_delete_unreferenced_user_and_missing_ids(rbac_client):
    assert (await rbac_client.delete("/users/outsider")).is_success
    for method, path in [("GET", ""), ("DELETE", ""), ("PUT", ""), ("POST", "/toggle-status")]:
        response = await rbac_client.request(method, "/users/outsider" + path, json={})
        assert response.status_code == 404


async def test_create_with_username_only_uses_default_password_and_can_login(
    rbac_client, rbac_sessions
):
    created = await rbac_client.post(
        "/users/", json={"username": " alice ", "full_name": "Alice"}
    )
    assert created.status_code == 200, created.text
    user = created.json()
    assert user["username"] == "alice"
    assert user["email"] is None
    async with rbac_sessions() as db:
        row = await db.get(User, user["id"])
        assert row.username == "alice" and row.email is None
        assert security.verify_password("Qzyh@123", row.hashed_password)

    duplicate = await rbac_client.post(
        "/users/", json={"username": "ALICE", "full_name": "Another Alice"}
    )
    assert duplicate.status_code == 400
    assert duplicate.json()["detail"] == "该用户名（工号）已被占用"

    for identifier in ("alice", "ALICE"):
        login = await rbac_client.post(
            "/auth/login",
            data={"username": identifier, "password": "Qzyh@123"},
        )
        assert login.status_code == 200, login.text
        assert login.json()["access_token"]

    cleared = await rbac_client.put(f"/users/{user['id']}", json={"email": None})
    assert cleared.status_code == 200 and cleared.json()["email"] is None
    assert (await rbac_client.put("/users/owner", json={"username": "", "email": None})).status_code in (400, 422)


async def test_email_login_and_required_login_identifier(rbac_client):
    created = await rbac_client.post(
        "/users/",
        json={"username": "bob", "email": "bob@example.org", "full_name": "Bob"},
    )
    assert created.status_code == 200, created.text
    login = await rbac_client.post(
        "/auth/login", data={"username": "bob@example.org", "password": "Qzyh@123"}
    )
    assert login.status_code == 200, login.text
    missing = await rbac_client.post("/users/", json={"full_name": "No Login"})
    assert missing.status_code == 422


async def test_default_password_forces_password_change_before_api_use(
    rbac_client, rbac_sessions
):
    created = await rbac_client.post(
        "/users/", json={"username": "newbie", "full_name": "New User"}
    )
    assert created.status_code == 200, created.text
    user = created.json()
    assert user["must_change_password"] is True
    async with rbac_sessions() as db:
        row = await db.get(User, user["id"])
        assert row.must_change_password is True

    login = await rbac_client.post(
        "/auth/login", data={"username": "newbie", "password": "Qzyh@123"}
    )
    assert login.status_code == 200, login.text
    body = login.json()
    assert body["must_change_password"] is True
    headers = {"Authorization": f"Bearer {body['access_token']}"}

    blocked = await rbac_client.get("/projects/", headers=headers)
    assert blocked.status_code == 403
    assert blocked.json()["detail"] == "请先修改初始密码"
    me = await rbac_client.get("/users/me", headers=headers)
    assert me.status_code == 200 and me.json()["must_change_password"] is True

    changed = await rbac_client.put(
        "/users/me", json={"password": "NewPassword123"}, headers=headers
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["must_change_password"] is False
    # Password update revokes older tokens, so sign in again before continuing.
    login = await rbac_client.post(
        "/auth/login", data={"username": "newbie", "password": "NewPassword123"}
    )
    assert login.status_code == 200
    assert login.json()["must_change_password"] is False
    allowed = await rbac_client.get(
        "/projects/", headers={"Authorization": f"Bearer {login.json()['access_token']}"}
    )
    assert allowed.status_code == 200

    reset_default = await rbac_client.put(
        f"/users/{user['id']}", json={"password": "Qzyh@123"}
    )
    assert reset_default.status_code == 200
    assert reset_default.json()["must_change_password"] is True
    reset_custom = await rbac_client.put(
        f"/users/{user['id']}", json={"password": "AnotherPassword123"}
    )
    assert reset_custom.status_code == 200
    assert reset_custom.json()["must_change_password"] is False


async def test_email_is_editable_and_unique_while_username_is_immutable(
    rbac_client, rbac_sessions
):
    created = await rbac_client.post(
        "/users/", json={"username": "fixedname", "full_name": "Fixed Name"}
    )
    assert created.status_code == 200, created.text
    user_id = created.json()["id"]

    updated = await rbac_client.put(f"/users/{user_id}", json={"email": "fixed@example.org"})
    assert updated.status_code == 200, updated.text
    assert updated.json()["email"] == "fixed@example.org"
    duplicate_email = await rbac_client.put(f"/users/{user_id}", json={"email": "member@example.org"})
    assert duplicate_email.status_code == 400
    assert duplicate_email.json()["detail"] == "该邮箱已被注册"

    unchanged = await rbac_client.put(f"/users/{user_id}", json={"username": "fixedname"})
    assert unchanged.status_code == 200
    changed = await rbac_client.put(f"/users/{user_id}", json={"username": "renamed"})
    assert changed.status_code == 400
    assert changed.json()["detail"] == "用户名（工号）不可修改"

    login = await rbac_client.post(
        "/auth/login", data={"username": "fixedname@example.org", "password": "Qzyh@123"}
    )
    assert login.status_code == 400  # username is not an email-like login; use username below
    token = await rbac_client.post(
        "/auth/login", data={"username": "fixedname", "password": "Qzyh@123"}
    )
    assert token.status_code == 200, token.text
    headers = {"Authorization": f"Bearer {token.json()['access_token']}"}
    changed_email = await rbac_client.put(
        "/users/me", json={"email": "fixed2@example.org"}, headers=headers
    )
    # Password change is still required first, so only /users/me is accessible.
    assert changed_email.status_code == 200, changed_email.text
    assert changed_email.json()["email"] == "fixed2@example.org"
    duplicate_me = await rbac_client.put(
        "/users/me", json={"email": "member@example.org"}, headers=headers
    )
    assert duplicate_me.status_code == 400
    username_me = await rbac_client.put(
        "/users/me", json={"username": "renamed2"}, headers=headers
    )
    assert username_me.status_code == 400
    assert username_me.json()["detail"] == "用户名（工号）不可修改"
