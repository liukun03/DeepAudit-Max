"""Queue, concurrency, cancellation, and restart recovery for instant analyses."""

import asyncio
import json

from app.core.security import create_access_token
from app.models import InstantAnalysis
from app.services.instant_analysis import (
    INTERRUPTED_ANALYSIS_ERROR,
    instant_analysis_queue,
    recover_interrupted_instant_analyses,
)
from app.services.llm.service import LLMService


def _headers(user_id: str = "system_admin") -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(user_id)}"}


async def _wait_for(predicate, timeout: float = 3.0) -> None:
    deadline = asyncio.get_running_loop().time() + timeout
    while not predicate():
        if asyncio.get_running_loop().time() >= deadline:
            raise AssertionError("Timed out waiting for instant analysis state")
        await asyncio.sleep(0.01)


def _result() -> dict:
    return {
        "issues": [
            {
                "type": "security",
                "severity": "high",
                "title": "Unsafe call",
                "description": "Demo issue",
                "suggestion": "Replace it",
                "line": 1,
                "code_snippet": "eval(value)",
                "ai_explanation": "Avoid dynamic execution",
            }
        ],
        "quality_score": 88,
        "summary": {
            "total_issues": 1,
            "critical_issues": 0,
            "high_issues": 1,
            "medium_issues": 0,
            "low_issues": 0,
        },
        "metrics": {
            "complexity": 20,
            "maintainability": 88,
            "security": 65,
            "performance": 90,
        },
    }


async def test_instant_queue_runs_one_cancels_promotes_and_deletes(
    rbac_client, rbac_sessions, monkeypatch
):
    started: list[str] = []
    release_events: dict[str, asyncio.Event] = {}

    async def fake_prepare(self, db_session, rule_set_id=None, prompt_template_id=None, **kwargs):
        del self, db_session, rule_set_id, prompt_template_id, kwargs

        async def analyze(code: str, language: str):
            del language
            started.append(code)
            release_events[code] = asyncio.Event()
            await release_events[code].wait()
            return _result()

        return analyze

    previous_factory = instant_analysis_queue.set_session_factory(rbac_sessions)
    monkeypatch.setattr(LLMService, "prepare_code_analysis", fake_prepare)
    try:
        tasks = []
        for index in range(3):
            response = await rbac_client.post(
                "/scan/instant",
                headers=_headers(),
                json={"code": f"code-{index}", "language": "python"},
            )
            assert response.status_code == 202
            assert response.json()["status"] == "queued"
            tasks.append(response.json()["id"])

        await _wait_for(lambda: len(started) == 1)
        assert started == ["code-0"]

        history = await rbac_client.get("/scan/instant/history", headers=_headers())
        assert history.status_code == 200
        rows = history.json()
        status_by_id = {row["id"]: row["status"] for row in rows}
        assert status_by_id == {
            tasks[0]: "analyzing",
            tasks[1]: "queued",
            tasks[2]: "queued",
        }

        cancelled = await rbac_client.post(
            f"/scan/instant/history/{tasks[0]}/cancel", headers=_headers()
        )
        assert cancelled.status_code == 200
        assert cancelled.json()["status"] == "cancelled"
        await _wait_for(lambda: len(started) == 2)
        assert started[1] == "code-1"

        release_events["code-1"].set()
        await _wait_for(lambda: len(started) == 3)
        assert started[2] == "code-2"
        release_events["code-2"].set()

        async def all_finished() -> bool:
            current = await rbac_client.get("/scan/instant/history", headers=_headers())
            statuses = {row["id"]: row["status"] for row in current.json()}
            return statuses.get(tasks[1]) == "completed" and statuses.get(tasks[2]) == "completed"

        deadline = asyncio.get_running_loop().time() + 3
        while not await all_finished():
            if asyncio.get_running_loop().time() >= deadline:
                raise AssertionError("Queued analyses did not complete")
            await asyncio.sleep(0.02)

        history = await rbac_client.get("/scan/instant/history", headers=_headers())
        rows = history.json()
        status_by_id = {row["id"]: row["status"] for row in rows}
        assert status_by_id[tasks[0]] == "cancelled"
        assert status_by_id[tasks[1]] == "completed"
        assert status_by_id[tasks[2]] == "completed"
        completed_row = next(row for row in rows if row["id"] == tasks[1])
        assert completed_row["issues_count"] == 1
        assert completed_row["quality_score"] == 88
        assert json.loads(completed_row["analysis_result"])["quality_score"] == 88

        deleted = await rbac_client.delete(f"/scan/instant/history/{tasks[0]}", headers=_headers())
        assert deleted.status_code == 200
        history = await rbac_client.get("/scan/instant/history", headers=_headers())
        assert tasks[0] not in {row["id"] for row in history.json()}
    finally:
        await instant_analysis_queue.shutdown()
        instant_analysis_queue.set_session_factory(previous_factory)


async def test_instant_queue_limits_per_user_and_profile_with_live_settings(
    rbac_client, rbac_sessions, monkeypatch
):
    from app.models import LLMConfigProfile

    started: list[tuple[str, dict]] = []
    release_events: dict[str, asyncio.Event] = {}

    async def fake_prepare(self, db_session, rule_set_id=None, prompt_template_id=None, **kwargs):
        del db_session, rule_set_id, prompt_template_id, kwargs

        async def analyze(code: str, language: str):
            del language
            started.append((code, self._user_config))
            release_events[code] = asyncio.Event()
            await release_events[code].wait()
            return _result()

        return analyze

    async with rbac_sessions() as db:
        db.add_all(
            [
                LLMConfigProfile(
                    id="profile-a",
                    owner_id="system_admin",
                    name="Profile A",
                    llm_config="{}",
                    is_enabled=True,
                    is_default=True,
                ),
                LLMConfigProfile(
                    id="profile-b",
                    owner_id="system_admin",
                    name="Profile B",
                    llm_config="{}",
                    is_enabled=True,
                    is_default=False,
                ),
            ]
        )
        await db.commit()

    previous_factory = instant_analysis_queue.set_session_factory(rbac_sessions)
    monkeypatch.setattr(LLMService, "prepare_code_analysis", fake_prepare)
    try:
        first = await rbac_client.post(
            "/scan/instant",
            headers=_headers("system_admin"),
            json={"code": "a-0", "language": "python"},
        )
        assert first.status_code == 202
        assert first.json()["llm_config_id"] == "profile-a"
        second = await rbac_client.post(
            "/scan/instant",
            headers=_headers("system_admin"),
            json={"code": "a-1", "language": "python"},
        )
        assert second.status_code == 202
        other_profile = await rbac_client.post(
            "/scan/instant",
            headers=_headers("system_admin"),
            json={"code": "b-0", "language": "python", "llm_config_id": "profile-b"},
        )
        assert other_profile.status_code == 202
        assert other_profile.json()["llm_config_id"] == "profile-b"
        other_user = await rbac_client.post(
            "/scan/instant",
            headers=_headers("member"),
            json={"code": "m-0", "language": "python"},
        )
        assert other_user.status_code == 202

        await _wait_for(lambda: len(started) == 3)
        assert {code for code, _ in started} == {"a-0", "b-0", "m-0"}
        assert "a-1" not in {code for code, _ in started}

        updated = await rbac_client.put(
            "/config/system-settings",
            headers=_headers("system_admin"),
            json={"instantAnalysisMaxConcurrentPerProfile": 2},
        )
        assert updated.status_code == 200
        await _wait_for(lambda: len(started) == 4)
        assert "a-1" in {code for code, _ in started}

        for event in release_events.values():
            event.set()
    finally:
        await instant_analysis_queue.shutdown()
        instant_analysis_queue.set_session_factory(previous_factory)


async def test_restart_marks_interrupted_instant_analyses_failed(rbac_sessions):
    async with rbac_sessions() as db:
        db.add_all(
            [
                InstantAnalysis(id="queued", user_id="member", language="python", status="queued"),
                InstantAnalysis(id="running", user_id="member", language="go", status="analyzing"),
                InstantAnalysis(id="done", user_id="member", language="java", status="completed"),
            ]
        )
        await db.commit()

        await recover_interrupted_instant_analyses(db)

        for task_id in ("queued", "running"):
            record = await db.get(InstantAnalysis, task_id)
            assert record.status == "failed"
            assert record.error_message == INTERRUPTED_ANALYSIS_ERROR
            assert record.completed_at is not None

        finished = await db.get(InstantAnalysis, "done")
        assert finished.status == "completed"
        assert finished.error_message is None
