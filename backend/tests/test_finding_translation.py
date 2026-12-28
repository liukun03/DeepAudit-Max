"""System settings and API coverage for on-demand Chinese finding translation."""

import asyncio
import json

import pytest
from app.api.v1.endpoints import agent_tasks
from app.core.security import create_access_token
from app.models import AgentFinding, AgentTask, LLMConfigProfile, Project
from app.services import report_jobs as report_jobs_service
from app.services.audit_engine.report_html import build_html_report
from app.services.audit_engine.reports import build_json_report, build_markdown_report
from app.services.finding_translation import store_translation
from app.services.llm.config_profiles import encrypt_profile_config


def _headers(user_id: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(user_id)}"}


def _profile(profile_id: str = "profile-1", owner_id: str = "system_admin") -> LLMConfigProfile:
    return LLMConfigProfile(
        id=profile_id,
        owner_id=owner_id,
        name="Translator",
        llm_config=encrypt_profile_config(
            {
                "llmProvider": "openai",
                "llmModel": "gpt-test",
                "llmApiKey": "secret-key",
                "llmBaseUrl": "https://api.openai.com/v1",
            }
        ),
        is_enabled=True,
        is_public=False,
    )


def _finding(task_id: str = "task-1", finding_id: str = "finding-1") -> AgentFinding:
    return AgentFinding(
        id=finding_id,
        task_id=task_id,
        vulnerability_type="sql_injection",
        severity="high",
        title="SQL injection in login",
        description="User input is interpolated into SQL.",
        suggestion="Use parameterized queries.",
        fix_description="Use parameterized queries.",
        critic_reasoning="Confirmed from source.",
        attack_preconditions="Remote access to login endpoint.",
        evidence_chain=[
            {
                "step": 1,
                "role": "source",
                "file_path": "app.py",
                "line_start": 10,
                "line_end": 12,
                "explanation": "Request input reaches the query.",
            }
        ],
        counter_evidence=[
            {
                "file_path": "app.py",
                "line_start": 20,
                "line_end": 21,
                "note": "No sanitizer is present.",
                "observation": "Raw string formatting.",
            }
        ],
        poc_steps=["Start the app", "Send a quote payload"],
    )


@pytest.fixture
def fake_llm(monkeypatch):
    calls: list[dict] = []

    class FakeLLMService:
        def __init__(self, user_config=None):
            self.user_config = user_config or {}
            calls.append({"user_config": self.user_config, "messages": None})

        async def chat_completion(self, messages, **kwargs):
            del kwargs
            calls[-1]["messages"] = messages
            source = json.loads(
                messages[1]["content"].split("<finding_json>")[1].split("</finding_json>")[0]
            )
            translated = {}
            for key, value in source.items():
                if isinstance(value, str):
                    translated[key] = f"中文：{value}"
                elif key == "poc_steps":
                    translated[key] = [f"中文：{step}" for step in value]
                elif key == "evidence_chain":
                    translated[key] = [
                        {**item, "explanation": f"中文：{item['explanation']}"} if item else {}
                        for item in value
                    ]
                elif key == "counter_evidence":
                    translated[key] = [
                        {sub: f"中文：{val}" for sub, val in item.items()} if item else {}
                        for item in value
                    ]
            return {"content": json.dumps(translated, ensure_ascii=False)}

        async def close(self):
            return None

    monkeypatch.setattr(agent_tasks, "LLMService", FakeLLMService)
    monkeypatch.setattr(report_jobs_service, "LLMService", FakeLLMService)
    return calls


async def test_finding_translation_settings_and_public_feature_flag(rbac_client, rbac_sessions):
    member_headers = _headers("member")
    assert (await rbac_client.get("/config/features")).json() == {
        "findingTranslationEnabled": False,
        "enabledEngines": ["standard"],
    }
    assert (
        await rbac_client.put(
            "/config/system-settings",
            json={"findingTranslationEnabled": True},
            headers=member_headers,
        )
    ).status_code == 403

    async with rbac_sessions() as db:
        db.add(_profile())
        await db.commit()

    enabled = await rbac_client.put(
        "/config/system-settings", json={"findingTranslationEnabled": True}
    )
    assert enabled.status_code == 200, enabled.text
    assert enabled.json()["findingTranslationEnabled"] is True
    assert enabled.json()["findingTranslationLlmConfigId"] == ""
    assert (await rbac_client.get("/config/features")).json() == {
        "findingTranslationEnabled": True,
        "enabledEngines": ["standard"],
    }
    assert (await rbac_client.get("/config/defaults")).json()["findingTranslationEnabled"] is True

    specific = await rbac_client.put(
        "/config/system-settings",
        json={"findingTranslationLlmConfigId": "profile-1"},
    )
    assert specific.status_code == 200, specific.text
    assert specific.json()["findingTranslationLlmConfigId"] == "profile-1"

    missing = await rbac_client.put(
        "/config/system-settings",
        json={"findingTranslationLlmConfigId": "missing-profile"},
    )
    assert missing.status_code == 400

    follow_user = await rbac_client.put(
        "/config/system-settings",
        json={"findingTranslationLlmConfigId": ""},
    )
    assert follow_user.status_code == 200
    assert follow_user.json()["findingTranslationLlmConfigId"] == ""

    # Omitting the field preserves the saved toggle and selection.
    preserved = await rbac_client.put(
        "/config/system-settings", json={"registrationApprovalRequired": True}
    )
    assert preserved.status_code == 200
    assert preserved.json()["findingTranslationEnabled"] is True


async def test_translate_finding_requires_enabled_feature_and_caches_result(
    rbac_client, rbac_sessions, fake_llm
):
    async with rbac_sessions() as db:
        db.add_all(
            [
                Project(id="project-1", name="Demo", owner_id="member"),
                AgentTask(id="task-1", project_id="project-1", created_by="member"),
                _finding(),
                _profile(),
            ]
        )
        await db.commit()

    member_headers = _headers("member")
    disabled = await rbac_client.post(
        "/agent-tasks/task-1/findings/finding-1/translate", headers=member_headers
    )
    assert disabled.status_code == 403

    await rbac_client.put(
        "/config/system-settings",
        json={"findingTranslationEnabled": True, "findingTranslationLlmConfigId": "profile-1"},
    )
    translated = await rbac_client.post(
        "/agent-tasks/task-1/findings/finding-1/translate", headers=member_headers
    )
    assert translated.status_code == 200, translated.text
    payload = translated.json()
    assert payload["cached"] is False
    assert payload["model"] == "Translator"
    assert payload["translation"]["title"] == "中文：SQL injection in login"
    assert payload["translation"]["evidence_chain"][0]["explanation"].startswith("中文：")
    assert payload["translation"]["counter_evidence"][0]["note"].startswith("中文：")
    assert payload["translation"]["poc_steps"][0].startswith("中文：")
    assert fake_llm[0]["user_config"]["llmConfig"]["llmModel"] == "gpt-test"
    # Code/paths/identifiers stay out of the translation request payload.
    prompt_source = fake_llm[0]["messages"][1]["content"]
    assert "app.py" not in prompt_source
    assert "SELECT" not in prompt_source

    cached = await rbac_client.post(
        "/agent-tasks/task-1/findings/finding-1/translate", headers=member_headers
    )
    assert cached.status_code == 200
    assert cached.json()["cached"] is True
    assert len(fake_llm) == 1

    listed = await rbac_client.get("/agent-tasks/task-1/findings", headers=member_headers)
    assert listed.status_code == 200
    assert listed.json()[0]["translation"]["title"] == "中文：SQL injection in login"


async def test_reports_use_cached_translation_only_for_chinese_locale():
    task = AgentTask(id="task-report", project_id="project-1", created_by="member")
    finding = _finding(task_id="task-report")
    store_translation(
        finding,
        {
            "title": "中文标题",
            "description": "中文描述",
            "suggestion": "中文修复",
            "fix_description": "中文修复",
            "critic_reasoning": "中文复核理由",
            "attack_preconditions": "中文前置条件",
            "poc_steps": ["中文步骤"],
            "evidence_chain": [{"step": 1, "explanation": "中文证据说明"}],
            "counter_evidence": [{"note": "中文备注", "observation": "中文观察"}],
        },
        model="Translator",
    )

    zh_markdown = build_markdown_report(task, "Demo", [finding], locale="zh-CN")
    assert "中文标题" in zh_markdown
    assert "中文描述" in zh_markdown
    assert "中文证据说明" in zh_markdown
    assert "中文修复" in zh_markdown
    assert "SQL injection in login" not in zh_markdown

    en_markdown = build_markdown_report(task, "Demo", [finding], locale="en-US")
    assert "SQL injection in login" in en_markdown
    assert "User input is interpolated into SQL." in en_markdown
    assert "中文标题" not in en_markdown

    zh_json = build_json_report(task, "Demo", [finding], locale="zh-CN")
    assert zh_json["findings"][0]["title"] == "中文标题"
    assert zh_json["findings"][0]["evidence_chain"][0]["explanation"] == "中文证据说明"
    en_json = build_json_report(task, "Demo", [finding], locale="en-US")
    assert en_json["findings"][0]["title"] == "SQL injection in login"

    zh_html = build_html_report(task, "Demo", [finding], locale="zh-CN")
    assert "中文标题" in zh_html
    en_html = build_html_report(task, "Demo", [finding], locale="en-US")
    assert "SQL injection in login" in en_html


async def test_translate_finding_follows_current_user_default_model(
    rbac_client, rbac_sessions, fake_llm
):
    async with rbac_sessions() as db:
        db.add_all(
            [
                Project(id="project-1", name="Demo", owner_id="member"),
                AgentTask(id="task-1", project_id="project-1", created_by="member"),
                _finding(),
                _profile(profile_id="member-default", owner_id="member"),
                _profile(profile_id="public-default", owner_id="system_admin"),
            ]
        )
        public = await db.get(LLMConfigProfile, "public-default")
        public.is_public = True
        public.is_default = True
        await db.commit()

    await rbac_client.put("/config/system-settings", json={"findingTranslationEnabled": True})
    result = await rbac_client.post(
        "/agent-tasks/task-1/findings/finding-1/translate", headers=_headers("member")
    )
    assert result.status_code == 200, result.text
    # Member's own profile is their default before public shared profiles.
    assert fake_llm[0]["user_config"]["llmConfig"]["llmModel"] == "gpt-test"


async def test_report_job_translates_missing_findings_and_serves_download(
    rbac_client, rbac_sessions, fake_llm, monkeypatch
):
    monkeypatch.setattr(report_jobs_service, "async_session_factory", rbac_sessions)
    async with rbac_sessions() as db:
        db.add_all(
            [
                Project(id="project-1", name="Demo", owner_id="member"),
                AgentTask(id="task-1", project_id="project-1", created_by="member"),
                _finding(),
                _profile(profile_id="member-default", owner_id="member"),
            ]
        )
        await db.commit()

    await rbac_client.put("/config/system-settings", json={"findingTranslationEnabled": True})
    member_headers = _headers("member")
    status_before = await rbac_client.get(
        "/agent-tasks/task-1/report-translation-status", headers=member_headers
    )
    assert status_before.status_code == 200, status_before.text
    assert status_before.json()["missing_findings"] == 1

    created = await rbac_client.post(
        "/agent-tasks/task-1/report-jobs",
        json={"format": "markdown", "locale": "zh-CN"},
        headers=member_headers,
    )
    assert created.status_code == 200, created.text
    job_id = created.json()["id"]
    assert created.json()["status"] == "queued"

    jobs = []
    for _ in range(80):
        await asyncio.sleep(0.05)
        listing = await rbac_client.get(
            "/agent-tasks/report-jobs",
            params={"project_id": "project-1"},
            headers=member_headers,
        )
        assert listing.status_code == 200, listing.text
        jobs = listing.json()
        if jobs and jobs[0]["status"] in {"completed", "failed"}:
            break
    assert jobs and jobs[0]["status"] == "completed", jobs
    assert jobs[0]["locale"] == "zh-CN"
    assert jobs[0]["progress_total"] == 1
    assert jobs[0]["progress_current"] == 1

    status_after = await rbac_client.get(
        "/agent-tasks/task-1/report-translation-status", headers=member_headers
    )
    assert status_after.json()["missing_findings"] == 0
    assert status_after.json()["translated_findings"] == 1

    download = await rbac_client.get(
        f"/agent-tasks/report-jobs/{job_id}/download", headers=member_headers
    )
    assert download.status_code == 200, download.text
    assert download.headers["content-type"].startswith("text/markdown")
    assert download.headers["content-disposition"].startswith('attachment; filename="Demo_')
    assert download.headers["content-disposition"].endswith('_zh-CN.md"')
    markdown = download.content.decode("utf-8")
    assert "中文：SQL injection in login" in markdown
    assert "中文：User input is interpolated into SQL." in markdown
    assert fake_llm
