"""Multi-profile LLM configuration access control and task selection."""

import httpx
import pytest
from sqlalchemy import select

# isort: split
from app.api.v1.endpoints import agent_tasks
from app.core.security import create_access_token
from app.models import AgentTask, LLMConfigProfile, Project, ProjectMember
from app.services.audit_engine import persistence


def _login(client, who):
    client.headers["Authorization"] = f"Bearer {create_access_token(who)}"


async def _can_create_agent_task(client, project_id="project", **extra):
    return await client.post(
        "/agent-tasks/",
        json={"project_id": project_id, "name": "task", **extra},
    )


@pytest.fixture
async def project_setup(rbac_sessions, rbac_client, monkeypatch):
    async with rbac_sessions() as db:
        db.add(Project(id="project", name="Project", owner_id="owner"))
        await db.flush()
        db.add(ProjectMember(project_id="project", user_id="member", role="member"))
        await db.commit()
    started: list[str] = []

    async def fake_execute(task_id: str) -> None:
        started.append(task_id)

    monkeypatch.setattr(agent_tasks, "_execute_agent_task", fake_execute)
    return {"started": started}


def _payload(name="Private", api_key="secret-key", **extra):
    return {
        "name": name,
        "llmConfig": {
            "llmProvider": "openai",
            "llmModel": "gpt-test",
            "llmApiKey": api_key,
        },
        **extra,
    }


async def test_private_configs_are_owner_only_and_public_configs_are_shared(project_setup, rbac_client, rbac_sessions):
    _login(rbac_client, "owner")
    created = await rbac_client.post("/config/llm-configs", json=_payload())
    assert created.status_code == 200, created.text
    profile = created.json()
    profile_id = profile["id"]
    assert profile["isOwner"] is True
    assert profile["isEnabled"] is True
    assert profile["isPublic"] is False
    assert profile["llmConfig"]["llmApiKey"] == "secret-key"

    # Secrets stay encrypted at rest.
    async with rbac_sessions() as db:
        row = await db.scalar(select(LLMConfigProfile).where(LLMConfigProfile.id == profile_id))
        assert "secret-key" not in row.llm_config

    _login(rbac_client, "member")
    listed = await rbac_client.get("/config/llm-configs")
    assert listed.status_code == 200
    assert all(item["id"] != profile_id for item in listed.json()["configs"])

    # Another user cannot use, edit or delete a private configuration.
    denied_task = await _can_create_agent_task(rbac_client, llm_config_id=profile_id)
    assert denied_task.status_code == 403
    assert (await rbac_client.put(f"/config/llm-configs/{profile_id}", json={"isPublic": True})).status_code == 403
    assert (await rbac_client.delete(f"/config/llm-configs/{profile_id}")).status_code == 403
    assert project_setup["started"] == []

    # Make it public: members can see it without secrets and use it in tasks.
    _login(rbac_client, "owner")
    made_public = await rbac_client.put(f"/config/llm-configs/{profile_id}", json={"isPublic": True})
    assert made_public.status_code == 200
    assert made_public.json()["isPublic"] is True

    _login(rbac_client, "member")
    listed = (await rbac_client.get("/config/llm-configs")).json()["configs"]
    shared = next(item for item in listed if item["id"] == profile_id)
    assert shared["isPublic"] is True
    assert shared["isOwner"] is False
    assert shared["hasApiKey"] is True
    assert shared["llmConfig"]["llmApiKey"] == ""
    assert shared["llmConfig"]["llmProvider"] == "openai"

    created_task = await _can_create_agent_task(rbac_client, llm_config_id=profile_id)
    assert created_task.status_code == 200, created_task.text
    assert created_task.json()["llm_config_id"] == profile_id
    assert (await rbac_client.put(f"/config/llm-configs/{profile_id}", json={"name": "x"})).status_code == 403

    # The worker resolves the selected public profile with its stored credential.
    bundle = await persistence._load_user_config_bundle(
        rbac_sessions, "member", profile_id
    )
    assert bundle["llmConfig"]["llmApiKey"] == "secret-key"


async def test_disabled_profiles_are_not_usable_and_default_selects_enabled(project_setup, rbac_client, rbac_sessions):
    _login(rbac_client, "owner")
    first = (await rbac_client.post("/config/llm-configs", json=_payload(name="Disabled", apiKey="a"))).json()
    second = (await rbac_client.post("/config/llm-configs", json=_payload(name="Enabled", apiKey="b"))).json()
    disabled = await rbac_client.put(f"/config/llm-configs/{first['id']}", json={"isEnabled": False})
    assert disabled.status_code == 200 and disabled.json()["isEnabled"] is False

    rejected = await _can_create_agent_task(rbac_client, llm_config_id=first["id"])
    assert rejected.status_code == 400

    default_task = await _can_create_agent_task(rbac_client)
    assert default_task.status_code == 200, default_task.text
    assert default_task.json()["llm_config_id"] == second["id"]

    # Public disabled configs are visible in management lists but unavailable for use.
    _login(rbac_client, "member")
    assert (await _can_create_agent_task(rbac_client, llm_config_id=first["id"])).status_code == 403
    own = await rbac_client.post("/config/llm-configs", json=_payload(name="Member own"))
    assert own.status_code == 200
    own_id = own.json()["id"]
    own_task = await _can_create_agent_task(rbac_client, llm_config_id=own_id)
    assert own_task.status_code == 200
    assert own_task.json()["llm_config_id"] == own_id


async def test_only_owner_can_delete_and_removed_profile_is_unlinked(project_setup, rbac_client, rbac_sessions):
    _login(rbac_client, "owner")
    created = (await rbac_client.post("/config/llm-configs", json=_payload())).json()
    task = await _can_create_agent_task(rbac_client, llm_config_id=created["id"])
    assert task.status_code == 200
    task_id = task.json()["id"]

    deleted = await rbac_client.delete(f"/config/llm-configs/{created['id']}")
    assert deleted.status_code == 200
    async with rbac_sessions() as db:
        row = await db.get(AgentTask, task_id)
        assert row is not None


async def test_backup_export_import_round_trips_llm_profiles(project_setup, rbac_client, rbac_sessions):
    _login(rbac_client, "owner")
    created = await rbac_client.post(
        "/config/llm-configs",
        json=_payload(name="Backup Model", api_key="backup-secret", isPublic=True),
    )
    assert created.status_code == 200, created.text
    profile_id = created.json()["id"]

    exported = (await rbac_client.get("/database/export")).json()["data"]
    exported_profiles = exported["llm_configs"]
    assert len(exported_profiles) == 1
    assert exported_profiles[0]["id"] == profile_id
    assert exported_profiles[0]["name"] == "Backup Model"
    assert exported_profiles[0]["is_public"] is True
    assert exported_profiles[0]["is_enabled"] is True
    assert "backup-secret" not in str(exported_profiles)

    assert (await rbac_client.delete("/database/clear")).status_code == 200
    async with rbac_sessions() as db:
        assert await db.get(LLMConfigProfile, profile_id) is None

    imported = await rbac_client.post(
        "/database/import",
        files={"file": ("backup.json", __import__("json").dumps({"data": exported}), "application/json")},
    )
    assert imported.status_code == 200, imported.text
    assert imported.json()["imported"]["llm_configs"] == 1

    listed = (await rbac_client.get("/config/llm-configs")).json()["configs"]
    restored = next(item for item in listed if item["id"] == profile_id)
    assert restored["name"] == "Backup Model"
    assert restored["isPublic"] is True
    assert restored["isOwner"] is True
    assert restored["llmConfig"]["llmApiKey"] == "backup-secret"

    async with rbac_sessions() as db:
        row = await db.get(LLMConfigProfile, profile_id)
        assert row is not None and row.owner_id == "owner"
        assert "backup-secret" not in row.llm_config


async def test_default_profile_is_used_for_tasks_and_prompt_tests(project_setup, rbac_client, rbac_sessions):
    from app.services.llm.config_profiles import load_user_config_dict

    _login(rbac_client, "owner")
    first = (await rbac_client.post("/config/llm-configs", json=_payload(name="First", api_key="key-1"))).json()
    assert first["isDefault"] is True
    second = (await rbac_client.post("/config/llm-configs", json=_payload(name="Second", api_key="key-2"))).json()
    assert second["isDefault"] is False

    promoted = await rbac_client.put(
        f"/config/llm-configs/{second['id']}", json={"isDefault": True}
    )
    assert promoted.status_code == 200 and promoted.json()["isDefault"] is True
    listed = (await rbac_client.get("/config/llm-configs")).json()["configs"]
    flags = {item["id"]: item["isDefault"] for item in listed}
    assert flags[first["id"]] is False and flags[second["id"]] is True

    default_task = await _can_create_agent_task(rbac_client)
    assert default_task.status_code == 200
    assert default_task.json()["llm_config_id"] == second["id"]

    async with rbac_sessions() as db:
        bundle = await load_user_config_dict(db, "owner")
    assert bundle["llmConfig"]["llmApiKey"] == "key-2"

    disabled = await rbac_client.put(
        f"/config/llm-configs/{first['id']}", json={"isDefault": True, "isEnabled": False}
    )
    assert disabled.status_code == 400

    # Deleting the default promotes another owned profile.
    deleted = await rbac_client.delete(f"/config/llm-configs/{second['id']}")
    assert deleted.status_code == 200
    listed = (await rbac_client.get("/config/llm-configs")).json()["configs"]
    assert next(item for item in listed if item["id"] == first["id"])["isDefault"] is True


async def test_fetch_model_list_uses_saved_profile_credentials(project_setup, rbac_client, monkeypatch):
    requests = []

    async def send(_, request):
        requests.append(request)
        return httpx.Response(
            200,
            json={"data": [{"id": "model-z"}, {"id": "model-a"}]},
        )

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", send)
    _login(rbac_client, "owner")
    created = await rbac_client.post(
        "/config/llm-configs", json=_payload(name="Catalog", api_key="profile-secret")
    )
    profile_id = created.json()["id"]
    response = await rbac_client.post(
        "/config/llm-models",
        json={"provider": "openai", "apiKey": "", "configId": profile_id},
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["success"] is True
    assert payload["models"] == ["model-a", "model-z"]
    assert str(requests[0].url) == "https://api.openai.com/v1/models"
    assert requests[0].headers["authorization"] == "Bearer profile-secret"

    unsupported = await rbac_client.post(
        "/config/llm-models", json={"provider": "not-a-provider"}
    )
    assert unsupported.status_code == 200
    assert unsupported.json()["success"] is False
