"""Execution handlers for durable task jobs consumed by the Worker process."""

from __future__ import annotations

import json
import logging
from datetime import UTC, datetime

from app.core.encryption import decrypt_sensitive_data
from app.models.agent_task import AgentTask
from app.models.audit import AuditTask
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


async def _execute_fast_scan_job(job: TaskJob, session_factory) -> None:
    from app.api.v1.endpoints.scan import process_zip_task
    from app.services import scanner as scanner_module
    from app.services.llm.config_profiles import LLMConfigAccessError, load_user_config_dict

    async with session_factory() as db:
        task = await db.get(AuditTask, job.task_id)
        if task is None or task.status != "pending":
            return
        try:
            config = json.loads(task.scan_config or "{}")
        except (TypeError, ValueError):
            config = {}
        if not isinstance(config, dict):
            config = {}
        task_type = task.task_type
        created_by = task.created_by
        llm_config_id = config.get("llm_config_id")
        try:
            user_config = await load_user_config_dict(db, created_by, llm_config_id)
        except LLMConfigAccessError as exc:
            task.status = "failed"
            task.completed_at = datetime.now(UTC)
            scanner_module.record_scan_failure(task, str(exc))
            await db.commit()
            raise RuntimeError(str(exc)) from exc
        user_config["scan_config"] = {
            "file_paths": config.get("file_paths") or [],
            "exclude_patterns": config.get("exclude_patterns") or [],
            "rule_set_id": config.get("rule_set_id"),
            "prompt_template_id": config.get("prompt_template_id"),
        }

    if task_type == "zip_upload":
        await process_zip_task(job.task_id, "", session_factory, user_config)
    else:
        await scanner_module.scan_repo_task(job.task_id, session_factory, user_config)


async def _execute_instant_job(job: TaskJob, session_factory, cancel_event) -> None:
    from app.services.instant_analysis import (
        InstantAnalysisPayload,
        execute_instant_payload,
        mark_failed,
    )
    from app.services.llm.config_profiles import LLMConfigAccessError, load_user_config_dict

    payload = job.payload if isinstance(job.payload, dict) else {}
    code_value = payload.get("code_encrypted")
    if not isinstance(code_value, str) or not code_value:
        await mark_failed(session_factory, job.task_id, "即时分析任务缺少代码内容")
        return
    user_id = payload.get("user_id")
    if not isinstance(user_id, str):
        await mark_failed(session_factory, job.task_id, "即时分析任务缺少用户信息")
        return
    try:
        code = decrypt_sensitive_data(code_value)
        async with session_factory() as db:
            user_config = await load_user_config_dict(db, user_id, payload.get("llm_config_id"))
    except LLMConfigAccessError as exc:
        await mark_failed(session_factory, job.task_id, str(exc))
        raise RuntimeError(str(exc)) from exc

    analysis_payload = InstantAnalysisPayload(
        task_id=job.task_id,
        user_id=user_id,
        code=code,
        language=str(payload.get("language") or ""),
        prompt_template_id=payload.get("prompt_template_id"),
        llm_config_id=payload.get("llm_config_id"),
        user_config=user_config,
        cancel_event=cancel_event,
    )
    await execute_instant_payload(session_factory, analysis_payload)


async def execute_claimed_job(job: TaskJob, session_factory, cancel_event) -> None:
    if job.kind == TaskJobKind.AGENT_AUDIT:
        await _execute_agent_job(job)
    elif job.kind == TaskJobKind.FILE_SCAN:
        await _execute_file_scan_job(job, session_factory, cancel_event)
    elif job.kind == TaskJobKind.FAST_SCAN:
        await _execute_fast_scan_job(job, session_factory)
    elif job.kind == TaskJobKind.INSTANT_ANALYSIS:
        await _execute_instant_job(job, session_factory, cancel_event)
    else:
        raise ValueError(f"Unsupported task job kind: {job.kind}")
