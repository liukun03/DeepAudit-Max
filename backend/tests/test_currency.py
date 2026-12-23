"""Estimated cost conversion from USD to CNY."""

from app.api.v1.endpoints.agent_tasks import _task_responses
from app.core.currency import usd_to_cny
from app.models import AgentTask, AgentTaskStatus, EngineMode, Project


def test_usd_to_cny_uses_configured_rate(mock_settings):
    mock_settings.USD_TO_CNY_RATE = 7.25

    assert usd_to_cny(0.01) == 0.0725
    assert usd_to_cny(None) is None


async def test_agent_task_response_exposes_converted_cost(rbac_sessions, mock_settings):
    mock_settings.USD_TO_CNY_RATE = 7.2
    async with rbac_sessions() as db:
        db.add(
            Project(
                id="project-cny",
                name="CNY",
                owner_id="owner",
                source_type="repository",
                is_active=True,
            )
        )
        db.add(
            AgentTask(
                id="task-cny",
                project_id="project-cny",
                name="Cost audit",
                status=AgentTaskStatus.COMPLETED,
                engine_version="v2",
                engine_mode=EngineMode.STANDARD,
                estimated_cost_usd=0.25,
                created_by="owner",
            )
        )
        await db.commit()

        task = await db.get(AgentTask, "task-cny")
        (response,) = await _task_responses(db, [task])

    assert response.estimated_cost_usd == 0.25
    assert response.estimated_cost_cny == 1.8
