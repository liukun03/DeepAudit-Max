"""Administrator-controlled public registration setting and registration defaults."""

import json

import pytest

from app.core import security
from app.core.security import create_access_token
from app.models import AgentTask, InstantAnalysis, Project, SystemSetting, User
from app.services.llm import types
from app.services.llm.types import trusted_model_endpoint
from app.services.system_settings import (
    ENABLED_ENGINES_KEY,
    INSTANT_ANALYSIS_MAX_CONCURRENT_PER_PROFILE_KEY,
    MODEL_ALLOWED_ENDPOINTS_KEY,
    SANDBOX_CPU_LIMIT_KEY,
    SANDBOX_MEMORY_LIMIT_MB_KEY,
    SANDBOX_PIDS_LIMIT_KEY,
    get_enabled_engines,
    get_instant_analysis_max_concurrent_per_profile,
    get_sandbox_resource_limits,
    load_runtime_model_allowed_endpoints,
    normalize_enabled_engines,
    normalize_instant_analysis_max_concurrent_per_profile,
    normalize_model_allowed_endpoints,
    normalize_sandbox_cpu_limit,
    normalize_sandbox_memory_limit_mb,
    normalize_sandbox_pids_limit,
)


def _headers(user_id: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(user_id)}"}


async def test_admin_toggles_public_registration_and_registration_uses_defaults(
    rbac_client, rbac_sessions
):
    member_headers = _headers("member")
    assert (
        await rbac_client.get("/config/system-settings", headers=member_headers)
    ).status_code == 403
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
    assert (await rbac_client.get("/config/defaults")).json()[
        "registrationApprovalRequired"
    ] is False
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
        "modelAllowedEndpoints": [],
        "enabledEngines": ["standard"],
        "instantAnalysisMaxConcurrentPerProfile": 1,
        "sandboxMemoryLimitMb": 1024,
        "sandboxCpuLimit": 2.0,
        "sandboxPidsLimit": 256,
        "findingTranslationEnabled": False,
        "findingTranslationLlmConfigId": "",
        "logModelCallsEnabled": False,
        "logRetentionDays": 30,
    }

    approval_enabled = await rbac_client.put(
        "/config/system-settings", json={"registrationApprovalRequired": True}
    )
    assert approval_enabled.status_code == 200, approval_enabled.text
    assert approval_enabled.json() == {
        "publicRegistrationEnabled": True,
        "registrationApprovalRequired": True,
        "modelAllowedEndpoints": [],
        "enabledEngines": ["standard"],
        "instantAnalysisMaxConcurrentPerProfile": 1,
        "sandboxMemoryLimitMb": 1024,
        "sandboxCpuLimit": 2.0,
        "sandboxPidsLimit": 256,
        "findingTranslationEnabled": False,
        "findingTranslationLlmConfigId": "",
        "logModelCallsEnabled": False,
        "logRetentionDays": 30,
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
        "modelAllowedEndpoints": [],
        "enabledEngines": ["standard"],
        "instantAnalysisMaxConcurrentPerProfile": 1,
        "sandboxMemoryLimitMb": 1024,
        "sandboxCpuLimit": 2.0,
        "sandboxPidsLimit": 256,
        "findingTranslationEnabled": False,
        "findingTranslationLlmConfigId": "",
        "logModelCallsEnabled": False,
        "logRetentionDays": 30,
    }


async def test_admin_configures_instant_analysis_concurrency_per_profile(
    rbac_client, rbac_sessions
):
    member_headers = _headers("member")
    assert (
        await rbac_client.get("/config/system-settings", headers=member_headers)
    ).status_code == 403
    assert (
        await rbac_client.put(
            "/config/system-settings",
            json={"instantAnalysisMaxConcurrentPerProfile": 2},
            headers=member_headers,
        )
    ).status_code == 403

    initial = await rbac_client.get("/config/system-settings")
    assert initial.status_code == 200
    assert initial.json()["instantAnalysisMaxConcurrentPerProfile"] == 1

    for value in (1, 20):
        saved = await rbac_client.put(
            "/config/system-settings",
            json={"instantAnalysisMaxConcurrentPerProfile": value},
        )
        assert saved.status_code == 200, saved.text
        assert saved.json()["instantAnalysisMaxConcurrentPerProfile"] == value
        current = await rbac_client.get("/config/system-settings")
        assert current.json()["instantAnalysisMaxConcurrentPerProfile"] == value

    async with rbac_sessions() as db:
        assert await get_instant_analysis_max_concurrent_per_profile(db) == 20


@pytest.mark.parametrize("value", [0, -1, 21, True, False, "2", 2.5])
async def test_instant_analysis_concurrency_rejects_invalid_values_without_partial_updates(
    rbac_client, monkeypatch, value
):
    monkeypatch.setattr(types.settings, "MODEL_ALLOWED_ENDPOINTS", "")
    monkeypatch.setattr(types.settings, "ALLOW_CUSTOM_MODEL_ENDPOINTS", True)
    before = await rbac_client.put(
        "/config/system-settings",
        json={
            "publicRegistrationEnabled": True,
            "modelAllowedEndpoints": ["https://existing.example.com/v1"],
            "instantAnalysisMaxConcurrentPerProfile": 3,
        },
    )
    assert before.status_code == 200, before.text

    rejected = await rbac_client.put(
        "/config/system-settings",
        json={
            "publicRegistrationEnabled": False,
            "modelAllowedEndpoints": ["https://changed.example.com/v1"],
            "instantAnalysisMaxConcurrentPerProfile": value,
        },
    )
    assert rejected.status_code == 400
    assert "并发" in rejected.json()["detail"]

    current = await rbac_client.get("/config/system-settings")
    assert current.json() == before.json()


@pytest.mark.parametrize("value", [0, -1, 21, True, False, "2", 2.5, None])
def test_instant_analysis_concurrency_normalizer_is_strict(value):
    with pytest.raises(ValueError):
        normalize_instant_analysis_max_concurrent_per_profile(value)


@pytest.mark.parametrize("stored", ["", "0", "-1", "21", "true", "2.5", "not-a-number"])
async def test_corrupt_instant_analysis_concurrency_setting_falls_back_to_one(
    rbac_sessions, stored
):
    async with rbac_sessions() as db:
        db.add(
            SystemSetting(
                key=INSTANT_ANALYSIS_MAX_CONCURRENT_PER_PROFILE_KEY,
                value=stored,
            )
        )
        await db.commit()

    async with rbac_sessions() as db:
        assert await get_instant_analysis_max_concurrent_per_profile(db) == 1


async def test_admin_manages_model_allowlist_and_it_applies_without_restart(
    rbac_client, monkeypatch
):
    monkeypatch.setattr(types.settings, "MODEL_ALLOWED_ENDPOINTS", "")
    monkeypatch.setattr(types.settings, "ALLOW_CUSTOM_MODEL_ENDPOINTS", True)
    private_endpoint = "http://172.172.32.231:8080/proxy/api/v1"
    member_headers = _headers("member")
    assert (
        await rbac_client.put(
            "/config/system-settings",
            json={"modelAllowedEndpoints": [private_endpoint]},
            headers=member_headers,
        )
    ).status_code == 403

    saved = await rbac_client.put(
        "/config/system-settings",
        json={
            "publicRegistrationEnabled": True,
            "registrationApprovalRequired": False,
            "modelAllowedEndpoints": [
                " http://172.172.32.231:8080/proxy/api/v1/ ",
                "https://relay.example.com/v1/",
                private_endpoint,
            ],
        },
    )
    assert saved.status_code == 200, saved.text
    assert saved.json() == {
        "publicRegistrationEnabled": True,
        "registrationApprovalRequired": False,
        "modelAllowedEndpoints": [
            private_endpoint,
            "https://relay.example.com/v1",
        ],
        "enabledEngines": ["standard"],
        "instantAnalysisMaxConcurrentPerProfile": 1,
        "sandboxMemoryLimitMb": 1024,
        "sandboxCpuLimit": 2.0,
        "sandboxPidsLimit": 256,
        "findingTranslationEnabled": False,
        "findingTranslationLlmConfigId": "",
        "logModelCallsEnabled": False,
        "logRetentionDays": 30,
    }
    assert trusted_model_endpoint(private_endpoint + "/") == private_endpoint
    with pytest.raises(ValueError):
        trusted_model_endpoint("http://172.172.32.231:8080/proxy/api/v2")
    with pytest.raises(ValueError):
        trusted_model_endpoint(private_endpoint + "/extra")
    assert trusted_model_endpoint("https://public-relay.example.com/v1/") == (
        "https://public-relay.example.com/v1"
    )

    current = await rbac_client.get("/config/system-settings")
    assert current.status_code == 200
    assert current.json()["modelAllowedEndpoints"] == saved.json()["modelAllowedEndpoints"]

    cleared = await rbac_client.put("/config/system-settings", json={"modelAllowedEndpoints": []})
    assert cleared.status_code == 200
    assert cleared.json()["modelAllowedEndpoints"] == []
    with pytest.raises(ValueError):
        trusted_model_endpoint(private_endpoint)
    assert types.runtime_allowed_endpoints() == frozenset()


async def test_origin_model_allowlist_authorizes_paths_on_the_same_origin(rbac_client, monkeypatch):
    monkeypatch.setattr(types.settings, "MODEL_ALLOWED_ENDPOINTS", "")
    monkeypatch.setattr(types.settings, "ALLOW_CUSTOM_MODEL_ENDPOINTS", True)
    origin = "http://172.172.32.231:8080"

    saved = await rbac_client.put(
        "/config/system-settings",
        json={"modelAllowedEndpoints": [origin]},
    )
    assert saved.status_code == 200, saved.text

    candidate = f"{origin}/proxy/api/v1"
    assert trusted_model_endpoint(candidate) == candidate
    assert types.is_allowlisted_endpoint(candidate) is True
    assert trusted_model_endpoint(f"{origin}/proxy/api") == f"{origin}/proxy/api"
    with pytest.raises(ValueError):
        trusted_model_endpoint("http://172.172.32.231:8081/proxy/api/v1")
    assert types.is_allowlisted_endpoint("https://172.172.32.231:8080/proxy/api/v1") is False
    with pytest.raises(ValueError):
        trusted_model_endpoint("http://172.172.32.232:8080/proxy/api/v1")


@pytest.mark.parametrize(
    "value",
    [
        "",
        "   ",
        "*",
        "models.example.com/v1",
        "file:///tmp/models",
        "http://user:password@models.example.com/v1",
        "http://models.example.com/v1?token=secret",
        "http://models.example.com/v1#fragment",
        "http://models.example.com:0/v1",
    ],
)
def test_model_allowlist_rejects_invalid_entries(value):
    with pytest.raises(ValueError, match="白名单地址格式无效|不能为空"):
        normalize_model_allowed_endpoints([value])


async def test_invalid_model_allowlist_update_is_atomic(rbac_client):
    before = await rbac_client.put(
        "/config/system-settings",
        json={
            "publicRegistrationEnabled": True,
            "registrationApprovalRequired": False,
            "modelAllowedEndpoints": ["http://172.172.32.231:8080/proxy/api/v1"],
        },
    )
    assert before.status_code == 200, before.text

    rejected = await rbac_client.put(
        "/config/system-settings",
        json={
            "publicRegistrationEnabled": False,
            "modelAllowedEndpoints": ["http://models.example.com/v1?token=secret"],
        },
    )
    assert rejected.status_code == 400
    assert "白名单地址格式无效" in rejected.json()["detail"]

    current = await rbac_client.get("/config/system-settings")
    assert current.json() == before.json()
    assert types.runtime_allowed_endpoints() == frozenset(
        {"http://172.172.32.231:8080/proxy/api/v1"}
    )


async def test_saved_model_allowlist_survives_restart_and_skips_corrupt_entries(rbac_sessions):
    async with rbac_sessions() as db:
        db.add(
            SystemSetting(
                key=MODEL_ALLOWED_ENDPOINTS_KEY,
                value=json.dumps(
                    [
                        "http://172.172.32.231:8080/proxy/api/v1/",
                        "not-a-url",
                        "http://172.172.32.231:8080/proxy/api/v1",
                    ]
                ),
            )
        )
        await db.commit()

    async with rbac_sessions() as db:
        loaded = await load_runtime_model_allowed_endpoints(db)

    assert loaded == ["http://172.172.32.231:8080/proxy/api/v1"]
    assert types.runtime_allowed_endpoints() == frozenset(loaded)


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
                AgentTask(
                    id="member-task",
                    project_id="member-project",
                    created_by="member",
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
    assert [project["id"] for project in exported.json()["data"]["projects"]] == ["member-project"]


def _limits(payload: dict) -> tuple:
    return (
        payload["sandboxMemoryLimitMb"],
        payload["sandboxCpuLimit"],
        payload["sandboxPidsLimit"],
    )


async def test_admin_configures_sandbox_resource_limits(rbac_client, rbac_sessions):
    member_headers = _headers("member")
    assert (
        await rbac_client.get("/config/system-settings", headers=member_headers)
    ).status_code == 403
    assert (
        await rbac_client.put(
            "/config/system-settings",
            json={"sandboxMemoryLimitMb": 2048},
            headers=member_headers,
        )
    ).status_code == 403

    initial = await rbac_client.get("/config/system-settings")
    assert initial.status_code == 200
    assert _limits(initial.json()) == (1024, 2.0, 256)

    saved = await rbac_client.put(
        "/config/system-settings",
        json={"sandboxMemoryLimitMb": 4096, "sandboxCpuLimit": 3.5, "sandboxPidsLimit": 512},
    )
    assert saved.status_code == 200, saved.text
    assert _limits(saved.json()) == (4096, 3.5, 512)
    current = await rbac_client.get("/config/system-settings")
    assert _limits(current.json()) == (4096, 3.5, 512)
    # Sending only the limits leaves the other system settings as they were
    for key in (
        "publicRegistrationEnabled",
        "registrationApprovalRequired",
        "modelAllowedEndpoints",
        "instantAnalysisMaxConcurrentPerProfile",
    ):
        assert current.json()[key] == initial.json()[key]

    async with rbac_sessions() as db:
        limits = await get_sandbox_resource_limits(db)
    assert (limits.memory_limit_mb, limits.cpu_limit, limits.pids_limit) == (4096, 3.5, 512)


@pytest.mark.parametrize(
    "patch",
    [
        {"sandboxMemoryLimitMb": 255},
        {"sandboxMemoryLimitMb": 65537},
        {"sandboxMemoryLimitMb": 2048.5},
        {"sandboxMemoryLimitMb": True},
        {"sandboxMemoryLimitMb": "2048"},
        {"sandboxCpuLimit": 0.49},
        {"sandboxCpuLimit": 16.01},
        {"sandboxCpuLimit": True},
        {"sandboxCpuLimit": "two"},
        {"sandboxPidsLimit": 31},
        {"sandboxPidsLimit": 4097},
        {"sandboxPidsLimit": 2.5},
        {"sandboxPidsLimit": True},
    ],
)
async def test_invalid_sandbox_limit_is_rejected_without_partial_updates(rbac_client, patch):
    before = await rbac_client.put(
        "/config/system-settings",
        json={"sandboxMemoryLimitMb": 2048, "sandboxCpuLimit": 2, "sandboxPidsLimit": 300},
    )
    assert before.status_code == 200, before.text

    rejected = await rbac_client.put(
        "/config/system-settings",
        json={
            "sandboxMemoryLimitMb": 4096,
            "sandboxCpuLimit": 4,
            "sandboxPidsLimit": 400,
            **patch,
        },
    )
    assert rejected.status_code == 400
    assert "沙箱" in rejected.json()["detail"]
    current = await rbac_client.get("/config/system-settings")
    assert current.json() == before.json()


@pytest.mark.parametrize(
    "value",
    [None, True, "2048", 2048.0, 255, 65537],
)
def test_sandbox_memory_limit_normalizer_is_strict(value):
    with pytest.raises(ValueError):
        normalize_sandbox_memory_limit_mb(value)


@pytest.mark.parametrize("value", [None, True, "2", "two", 0.25, 16.5, float("inf"), float("nan")])
def test_sandbox_cpu_limit_normalizer_is_strict(value):
    with pytest.raises(ValueError):
        normalize_sandbox_cpu_limit(value)


@pytest.mark.parametrize("value", [None, True, "256", 256.0, 31, 4097])
def test_sandbox_pids_limit_normalizer_is_strict(value):
    with pytest.raises(ValueError):
        normalize_sandbox_pids_limit(value)


def test_sandbox_cpu_limit_accepts_whole_and_fractional_cores():
    assert normalize_sandbox_cpu_limit(2) == 2.0
    assert normalize_sandbox_cpu_limit(0.5) == 0.5
    assert normalize_sandbox_cpu_limit(16) == 16.0
    assert normalize_sandbox_cpu_limit(3.254) == 3.25


@pytest.mark.parametrize(
    ("stored", "expected"),
    [
        ("", (1024, 2.0, 256)),
        ("not-a-number", (1024, 2.0, 256)),
        ("-5", (1024, 2.0, 256)),
        ("0", (1024, 2.0, 256)),
        ("999999", (1024, 2.0, 256)),
        ("2048", (2048, 2.0, 256)),
    ],
)
async def test_corrupt_sandbox_memory_setting_falls_back_to_the_default(
    rbac_sessions, stored, expected
):
    async with rbac_sessions() as db:
        db.add(SystemSetting(key=SANDBOX_MEMORY_LIMIT_MB_KEY, value=stored))
        await db.commit()
        limits = await get_sandbox_resource_limits(db)
    assert (limits.memory_limit_mb, limits.cpu_limit, limits.pids_limit) == expected


@pytest.mark.parametrize(
    ("stored", "expected"),
    [
        ("", 2.0),
        ("abc", 2.0),
        ("nan", 2.0),
        ("inf", 2.0),
        ("0.1", 2.0),
        ("100", 2.0),
        ("3.5", 3.5),
        ("4", 4.0),
    ],
)
async def test_corrupt_sandbox_cpu_setting_falls_back_to_the_default(
    rbac_sessions, stored, expected
):
    async with rbac_sessions() as db:
        db.add(SystemSetting(key=SANDBOX_CPU_LIMIT_KEY, value=stored))
        await db.commit()
        limits = await get_sandbox_resource_limits(db)
    assert limits.cpu_limit == expected


@pytest.mark.parametrize(("stored", "expected"), [("", 256), ("x", 256), ("16", 256), ("512", 512)])
async def test_corrupt_sandbox_pids_setting_falls_back_to_the_default(
    rbac_sessions, stored, expected
):
    async with rbac_sessions() as db:
        db.add(SystemSetting(key=SANDBOX_PIDS_LIMIT_KEY, value=stored))
        await db.commit()
        limits = await get_sandbox_resource_limits(db)
    assert limits.pids_limit == expected


async def test_admin_controls_enabled_analysis_engines(rbac_client, rbac_sessions):
    member_headers = _headers("member")
    assert (
        await rbac_client.get("/config/system-settings", headers=member_headers)
    ).status_code == 403
    assert (
        await rbac_client.put(
            "/config/system-settings",
            json={"enabledEngines": ["deep_joern"]},
            headers=member_headers,
        )
    ).status_code == 403

    initial = await rbac_client.get("/config/system-settings")
    assert initial.status_code == 200
    assert initial.json()["enabledEngines"] == ["standard"]
    features = await rbac_client.get("/config/features")
    assert features.status_code == 200
    assert features.json()["enabledEngines"] == ["standard"]

    saved = await rbac_client.put(
        "/config/system-settings",
        json={"enabledEngines": ["deep_codeql", "deep_joern", "deep_joern"]},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["enabledEngines"] == ["deep_joern", "deep_codeql"]
    current = await rbac_client.get("/config/system-settings")
    assert current.json()["enabledEngines"] == ["deep_joern", "deep_codeql"]
    assert (await rbac_client.get("/config/features")).json()["enabledEngines"] == [
        "deep_joern",
        "deep_codeql",
    ]
    async with rbac_sessions() as db:
        assert await get_enabled_engines(db) == ["deep_joern", "deep_codeql"]


@pytest.mark.parametrize(
    "value",
    [[], ["unknown"], "standard", [True], [{"engine": "standard"}]],
)
async def test_invalid_enabled_engine_update_is_rejected_without_partial_updates(
    rbac_client, value
):
    before = await rbac_client.put(
        "/config/system-settings",
        json={"enabledEngines": ["standard", "deep_joern"]},
    )
    assert before.status_code == 200, before.text
    rejected = await rbac_client.put(
        "/config/system-settings",
        json={"publicRegistrationEnabled": False, "enabledEngines": value},
    )
    assert rejected.status_code == 400
    assert "分析引擎" in rejected.json()["detail"]
    current = await rbac_client.get("/config/system-settings")
    assert current.json() == before.json()


@pytest.mark.parametrize(
    "stored",
    ["", "[]", "not-json", '{"standard": true}', '["unknown"]'],
)
async def test_corrupt_enabled_engine_setting_falls_back_to_standard(rbac_sessions, stored):
    async with rbac_sessions() as db:
        db.add(SystemSetting(key=ENABLED_ENGINES_KEY, value=stored))
        await db.commit()
    async with rbac_sessions() as db:
        assert await get_enabled_engines(db) == ["standard"]


@pytest.mark.parametrize(
    "value",
    [None, "standard", {"standard": True}, [], ["unknown"], ["standard", None]],
)
def test_enabled_engine_normalizer_is_strict(value):
    with pytest.raises(ValueError):
        normalize_enabled_engines(value)


def test_enabled_engine_normalizer_orders_and_deduplicates():
    assert normalize_enabled_engines(["deep_codeql", "standard", "deep_codeql"]) == [
        "standard",
        "deep_codeql",
    ]


async def test_tasks_can_only_use_enabled_analysis_engines(
    rbac_client, rbac_sessions, monkeypatch
):
    from app.api.v1.endpoints import agent_tasks

    async with rbac_sessions() as db:
        db.add(Project(id="engine-repo", name="Engine Repo", owner_id="system_admin"))
        await db.commit()

    async def fake_execute(task_id: str) -> None:
        return None

    monkeypatch.setattr(agent_tasks, "_execute_agent_task", fake_execute)

    async def create_task(**extra):
        return await rbac_client.post(
            "/agent-tasks/", json={"project_id": "engine-repo", **extra}
        )

    standard = await create_task(engine_mode="standard")
    assert standard.status_code == 200, standard.text
    assert standard.json()["engine_mode"] == "standard"

    disabled = await create_task(engine_mode="deep_joern")
    assert disabled.status_code == 400
    assert "已停用" in disabled.json()["detail"]

    saved = await rbac_client.put(
        "/config/system-settings", json={"enabledEngines": ["deep_joern"]}
    )
    assert saved.status_code == 200, saved.text

    rejected_standard = await create_task(engine_mode="standard")
    assert rejected_standard.status_code == 400
    assert "已停用" in rejected_standard.json()["detail"]

    deep = await create_task(engine_mode="deep_joern")
    assert deep.status_code == 200, deep.text
    assert deep.json()["engine_mode"] == "deep_joern"

    # Omitted engine_mode falls back to the first enabled engine.
    omitted = await create_task()
    assert omitted.status_code == 200, omitted.text
    assert omitted.json()["engine_mode"] == "deep_joern"

    # File-level quick scans keep using the standard executor regardless of engine toggles.
    file_scan = await create_task(analysis_mode="file_scan", engine_mode="standard")
    assert file_scan.status_code == 200, file_scan.text
    assert file_scan.json()["engine_mode"] == "standard"
