"""Execution handlers for durable task jobs consumed by the Worker process."""

from __future__ import annotations

import logging

from app.core.encryption import decrypt_sensitive_data
from app.models.agent_task import AgentTask
from app.models.task_job import TaskJob, TaskJobKind

logger = logging.getLogger(__name__)


async def _execute_agent_job(job: TaskJob) -> None:
    # The endpoint module owns the tested supervisor (timeout, ContextVar, cleanup).
    from app.api.v1.endpoints import agent_tasks

    payload = job.payload if isinstance(job.payload, dict) else {}
    await agent_tasks._execute_agent_task(
        job.task_id,
        resume=bool(payload.get("resume")),
        checkpoint_id=payload.get("checkpoint_id"),
    )


async def _execute_file_scan_job(job: TaskJob, session_factory, cancel_event) -> None:
    from app.services.audit_engine.fast_scan import run_file_scan_task

    async with session_factory() as db:
        task = await db.get(AgentTask, job.task_id)
        if task is None:
            return
    await run_file_scan_task(job.task_id, session_factory, cancel_event=cancel_event)


async def _execute_instant_job(job: TaskJob, session_factory, cancel_event) -> None:
    from app.services.instant_analysis import (
        InstantAnalysisPayload,
        execute_instant_payload,
        mark_failed,
    )
    from app.services.llm.config_profiles import (
        LLMConfigAccessError,
        load_frozen_user_config_dict,
        load_user_config_dict,
    )

    payload = job.payload if isinstance(job.payload, dict) else {}
    code_value = payload.get("code_encrypted")
    if not isinstance(code_value, str) or not code_value:
        await mark_failed(session_factory, job.task_id, "即时分析任务缺少代码内容")
        return
    user_id = payload.get("user_id")
    if not isinstance(user_id, str):
        await mark_failed(session_factory, job.task_id, "即时分析任务缺少用户信息")
        return
    profile_frozen = bool(payload.get("profile_frozen"))
    llm_config_id = payload.get("llm_config_id")
    try:
        code = decrypt_sensitive_data(code_value)
        async with session_factory() as db:
            if profile_frozen:
                user_config = await load_frozen_user_config_dict(db, user_id, llm_config_id)
            else:
                user_config = await load_user_config_dict(db, user_id, llm_config_id)
    except LLMConfigAccessError as exc:
        await mark_failed(session_factory, job.task_id, str(exc))
        raise RuntimeError(str(exc)) from exc

    analysis_payload = InstantAnalysisPayload(
        task_id=job.task_id,
        user_id=user_id,
        code=code,
        language=str(payload.get("language") or ""),
        prompt_template_id=payload.get("prompt_template_id"),
        llm_config_id=llm_config_id,
        user_config=user_config,
        profile_frozen=profile_frozen,
        cancel_event=cancel_event,
    )
    await execute_instant_payload(session_factory, analysis_payload)


async def execute_claimed_job(job: TaskJob, session_factory, cancel_event) -> None:
    if job.kind == TaskJobKind.AGENT_AUDIT:
        await _execute_agent_job(job)
    elif job.kind == TaskJobKind.FILE_SCAN:
        await _execute_file_scan_job(job, session_factory, cancel_event)
    elif job.kind == TaskJobKind.INSTANT_ANALYSIS:
        await _execute_instant_job(job, session_factory, cancel_event)
    else:
        raise ValueError(f"Unsupported task job kind: {job.kind}")
