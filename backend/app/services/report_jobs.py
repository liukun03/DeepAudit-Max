"""Background report exports that translate missing findings before rendering."""

from __future__ import annotations

import asyncio
import json
import logging
from datetime import UTC, datetime
from typing import Any

from app.db.session import async_session_factory
from app.models.agent_task import (
    AgentFinding,
    AgentReportJob,
    AgentTask,
    AnalysisMode,
    CriticVerdict,
)
from app.models.llm_config import LLMConfigProfile
from app.models.project import Project
from app.services.audit_engine.report_html import build_html_report
from app.services.audit_engine.reports import build_json_report, build_markdown_report
from app.services.finding_translation import (
    build_translation_source,
    get_cached_translation,
    store_translation,
    translate_finding_fields,
)
from app.services.llm.config_profiles import (
    LLMConfigAccessError,
    decrypt_profile_config,
    resolve_llm_config,
)
from app.services.llm.service import LLMService
from app.services.report_naming import build_report_filename
from app.services.report_options import (
    ReportOptions,
    apply_json_report_options,
    filter_report_payload,
)
from app.services.system_settings import (
    get_finding_translation_enabled,
    get_finding_translation_llm_config_id,
)
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

logger = logging.getLogger(__name__)

REPORT_JOB_QUEUED = "queued"
REPORT_JOB_TRANSLATING = "translating"
REPORT_JOB_GENERATING = "generating"
REPORT_JOB_COMPLETED = "completed"
REPORT_JOB_FAILED = "failed"
ACTIVE_REPORT_JOB_STATUSES = (REPORT_JOB_QUEUED, REPORT_JOB_TRANSLATING, REPORT_JOB_GENERATING)
TRANSLATION_CONCURRENCY = 3

_report_job_tasks: set[asyncio.Task[None]] = set()


class ReportJobError(Exception):
    """User-facing failure while preparing a report."""


def schedule_report_job(job_id: str) -> None:
    task = asyncio.create_task(run_report_job(job_id))
    _report_job_tasks.add(task)
    task.add_done_callback(_report_job_tasks.discard)


async def _load_active_findings(db: AsyncSession, task: AgentTask) -> list[AgentFinding]:
    sev_rank = case_severity_rank()
    findings = (
        (
            await db.execute(
                select(AgentFinding)
                .where(AgentFinding.task_id == task.id)
                .order_by(sev_rank, AgentFinding.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    if task.analysis_mode == AnalysisMode.FILE_SCAN:
        return list(findings)
    return [finding for finding in findings if finding.critic_verdict != CriticVerdict.REJECTED_FP]


def case_severity_rank():
    from sqlalchemy import case

    return case(
        (func.lower(AgentFinding.severity) == "critical", 1),
        (func.lower(AgentFinding.severity) == "high", 2),
        (func.lower(AgentFinding.severity) == "medium", 3),
        (func.lower(AgentFinding.severity) == "low", 4),
        else_=5,
    )


async def report_translation_status(
    db: AsyncSession, task: AgentTask
) -> tuple[list[AgentFinding], int, int]:
    findings = await _load_active_findings(db, task)
    translated = sum(1 for finding in findings if get_cached_translation(finding) is not None)
    return findings, translated, len(findings) - translated


async def create_report_job(
    db: AsyncSession,
    *,
    task: AgentTask,
    user_id: str,
    report_format: str,
    locale: str,
    options: dict[str, Any],
) -> AgentReportJob:
    job = AgentReportJob(
        task_id=task.id,
        project_id=task.project_id,
        created_by=user_id,
        format=report_format,
        locale=locale,
        options=options,
        status=REPORT_JOB_QUEUED,
    )
    db.add(job)
    await db.commit()
    await db.refresh(job)
    schedule_report_job(job.id)
    return job


async def _bump_progress(job_id: str) -> None:
    async with async_session_factory() as db:
        await db.execute(
            update(AgentReportJob)
            .where(AgentReportJob.id == job_id)
            .values(progress_current=AgentReportJob.progress_current + 1)
        )
        await db.commit()


async def _translation_service_config(
    db: AsyncSession, user_id: str | None
) -> tuple[dict[str, Any], str | None]:
    configured_config_id = await get_finding_translation_llm_config_id(db)
    if configured_config_id:
        profile = await db.get(LLMConfigProfile, configured_config_id)
        if profile is None or not profile.is_enabled:
            raise ReportJobError("翻译模型配置不存在或未启用")
        llm_config = decrypt_profile_config(profile)
        label = profile.name or llm_config.get("llmModel") or configured_config_id
        return {"llmConfig": llm_config}, label
    if not user_id:
        raise ReportJobError("报告创建人已不可用，无法使用其默认翻译模型")
    try:
        llm_config, resolved_profile_id = await resolve_llm_config(db, user_id)
    except LLMConfigAccessError as exc:
        raise ReportJobError(exc.detail) from exc
    if not llm_config:
        raise ReportJobError("当前用户尚未配置可用的翻译模型")
    return {"llmConfig": llm_config}, llm_config.get("llmModel") or resolved_profile_id


async def _translate_finding(
    finding_id: str, job_id: str, user_config: dict[str, Any], model_label: str | None
) -> None:
    async with async_session_factory() as db:
        finding = await db.get(AgentFinding, finding_id)
        if finding is None:
            await _bump_progress(job_id)
            return
        if get_cached_translation(finding) is not None:
            await _bump_progress(job_id)
            return
        source = build_translation_source(finding)
        if not source:
            await _bump_progress(job_id)
            return
        service = LLMService(user_config=user_config)
        service.log_context = {"purpose": "finding_translation"}
        try:
            translated = await translate_finding_fields(source, service)
        finally:
            await service.close()
        store_translation(finding, translated, model_label)
        await db.commit()
    await _bump_progress(job_id)


async def _translate_missing_findings(
    db: AsyncSession, job: AgentReportJob, findings: list[AgentFinding]
) -> None:
    if not await get_finding_translation_enabled(db):
        raise ReportJobError("漏洞翻译功能未开启，无法生成中文报告")
    missing = [finding for finding in findings if get_cached_translation(finding) is None]
    if not missing:
        return
    user_config, model_label = await _translation_service_config(db, job.created_by)
    job.status = REPORT_JOB_TRANSLATING
    job.progress_current = 0
    job.progress_total = len(missing)
    await db.commit()
    semaphore = asyncio.Semaphore(TRANSLATION_CONCURRENCY)

    async def translate(finding: AgentFinding) -> None:
        async with semaphore:
            await _translate_finding(finding.id, job.id, user_config, model_label)

    results = await asyncio.gather(
        *(translate(finding) for finding in missing), return_exceptions=True
    )
    failures = [result for result in results if isinstance(result, Exception)]
    if failures:
        detail = str(failures[0]) or "翻译失败"
        raise ReportJobError(f"翻译未完成：{detail}")


def _report_options(job: AgentReportJob) -> ReportOptions:
    raw = job.options if isinstance(job.options, dict) else {}
    return ReportOptions(
        include_code_snippets=bool(raw.get("include_code_snippets", True)),
        include_remediation=bool(raw.get("include_remediation", True)),
        include_metadata=bool(raw.get("include_metadata", True)),
        compact=bool(raw.get("compact", False)),
    )


async def _render_report(
    db: AsyncSession, job: AgentReportJob, task: AgentTask, findings: list[AgentFinding]
) -> tuple[bytes, str, str]:
    project = await db.get(Project, task.project_id)
    project_name = project.name if project else task.project_id
    options = _report_options(job)
    filename = build_report_filename(
        subject=project_name,
        locale=job.locale,
        extension=job.format,
        moment=job.created_at or datetime.now(UTC),
    ).name
    if job.format == "html":
        content = build_html_report(
            task, project_name, findings, locale=job.locale, options=options
        )
        return content.encode("utf-8"), "text/html; charset=utf-8", filename
    if job.format == "json":
        document = apply_json_report_options(
            build_json_report(task, project_name, findings, locale=job.locale), options
        )
        compact = job.options.get("compact", False) if isinstance(job.options, dict) else False
        content = json.dumps(
            document,
            ensure_ascii=False,
            separators=(",", ":") if compact else None,
            indent=None if compact else 2,
            default=str,
        )
        return content.encode("utf-8"), "application/json", filename
    if job.format == "pdf":
        from app.api.v1.endpoints.agent_tasks import _serialize_finding
        from app.services.finding_translation import localize_finding
        from app.services.report_generator import ReportGenerator

        active = [
            filter_report_payload(
                _serialize_finding(localize_finding(finding, job.locale)).model_dump(), options
            )
            for finding in findings
            if finding.critic_verdict != CriticVerdict.REJECTED_FP
        ]
        content = ReportGenerator.generate_agent_report(
            {
                "id": task.id,
                "engine_version": task.engine_version,
                "engine_mode": task.engine_mode,
                "analysis_mode": task.analysis_mode,
                "security_score": task.security_score,
                "quality_score": task.quality_score,
                "analyzed_files": task.analyzed_files,
                "total_files": task.total_files or 0,
            },
            active,
            project=project_name,
            locale=job.locale,
        )
        return content, "application/pdf", filename
    content = build_markdown_report(
        task, project_name, findings, locale=job.locale, options=options
    )
    return content.encode("utf-8"), "text/markdown; charset=utf-8", filename


async def _fail_report_job(job_id: str, error: str) -> None:
    async with async_session_factory() as db:
        job = await db.get(AgentReportJob, job_id)
        if job is None:
            return
        job.status = REPORT_JOB_FAILED
        job.error_message = error[:2000]
        job.completed_at = datetime.now(UTC)
        await db.commit()


async def run_report_job(job_id: str) -> None:
    try:
        async with async_session_factory() as db:
            job = await db.get(AgentReportJob, job_id)
            if job is None:
                return
            task = await db.get(AgentTask, job.task_id)
            if task is None:
                raise ReportJobError("审计任务不存在")
            job.status = REPORT_JOB_TRANSLATING
            job.started_at = datetime.now(UTC)
            await db.commit()
            findings = await _load_active_findings(db, task)
            if job.locale.lower().startswith("zh"):
                await _translate_missing_findings(db, job, findings)
            db.expire_all()
            job = await db.get(AgentReportJob, job_id)
            task = await db.get(AgentTask, job.task_id) if job is not None else None
            if job is None or task is None:
                return
            findings = await _load_active_findings(db, task)
            job.status = REPORT_JOB_GENERATING
            await db.commit()
            content, media_type, filename = await _render_report(db, job, task, findings)
            job.content = content
            job.media_type = media_type
            job.filename = filename
            job.status = REPORT_JOB_COMPLETED
            job.completed_at = datetime.now(UTC)
            await db.commit()
    except ReportJobError as exc:
        await _fail_report_job(job_id, str(exc))
    except Exception:
        logger.exception("Report job %s failed", job_id)
        await _fail_report_job(job_id, "报告生成失败，请稍后重试")
