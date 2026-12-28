import json
from datetime import UTC, datetime
from typing import Any, Literal

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Response,
)
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy.orm import selectinload

from app.api import deps
from app.core.config import is_queue_execution_mode
from app.core.encryption import encrypt_sensitive_data
from app.core.permissions import is_system_admin
from app.db.session import get_db
from app.models.analysis import InstantAnalysis
from app.models.task_job import TaskJobKind, TaskJobPriority
from app.models.user import User
from app.services.instant_analysis import (
    ACTIVE_ANALYSIS_STATUSES,
    DELETABLE_ANALYSIS_STATUSES,
    InstantAnalysisPayload,
    instant_analysis_queue,
    instant_resource_key,
)
from app.services.llm.config_profiles import (
    LLMConfigAccessError,
    load_user_config_dict,
    load_user_config_dict_with_profile,
)
from app.services.realtime import publish_control
from app.services.report_naming import build_report_filename
from app.services.task_queue import cancel_queued_jobs, enqueue_job

router = APIRouter()


class InstantAnalysisRequest(BaseModel):
    code: str
    language: str
    prompt_template_id: str | None = None
    llm_config_id: str | None = None


class InstantAnalysisResponse(BaseModel):
    id: str
    user_id: str | None = None
    username: str | None = None
    full_name: str | None = None
    email: str | None = None
    sequence: int = 0
    language: str
    issues_count: int
    quality_score: float
    analysis_time: float
    analysis_result: str  # JSON字符串，包含完整的分析结果
    created_at: datetime
    status: str = "completed"
    error_message: str | None = None
    started_at: datetime | None = None
    completed_at: datetime | None = None
    prompt_template_id: str | None = None
    llm_config_id: str | None = None

    class Config:
        from_attributes = True


async def get_user_config_dict(
    db: AsyncSession, user_id: str, llm_config_id: str | None = None
) -> dict:
    """获取用户配置字典（包含解密敏感字段），支持指定模型配置。"""
    try:
        return await load_user_config_dict(db, user_id, llm_config_id)
    except LLMConfigAccessError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


async def get_user_config_and_profile(
    db: AsyncSession, user_id: str, llm_config_id: str | None = None
) -> tuple[dict, str | None]:
    """Resolve the submit-time config and freeze the final model profile id."""
    try:
        return await load_user_config_dict_with_profile(db, user_id, llm_config_id)
    except LLMConfigAccessError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@router.post("/instant", response_model=InstantAnalysisResponse, status_code=202)
async def instant_analysis(
    req: InstantAnalysisRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
) -> Any:
    """Create an analysis task immediately and execute it from the bounded queue."""
    if not req.code.strip():
        raise HTTPException(status_code=400, detail="请输入要分析的代码")
    if not req.language.strip():
        raise HTTPException(status_code=400, detail="请选择编程语言")

    user_config, resolved_profile_id = await get_user_config_and_profile(
        db, current_user.id, req.llm_config_id
    )
    resource_key = instant_resource_key(current_user.id, resolved_profile_id)

    analysis = InstantAnalysis(
        user_id=current_user.id,
        language=req.language,
        code_content="",
        analysis_result="{}",
        issues_count=0,
        quality_score=0,
        analysis_time=0,
        status="queued",
        prompt_template_id=req.prompt_template_id,
        llm_config_id=resolved_profile_id,
    )
    queue_mode = is_queue_execution_mode()
    db.add(analysis)
    await db.flush()
    if queue_mode:
        enqueue_job(
            db,
            kind=TaskJobKind.INSTANT_ANALYSIS,
            task_id=analysis.id,
            priority=TaskJobPriority.INSTANT_ANALYSIS,
            resource_key=resource_key,
            payload={
                "user_id": current_user.id,
                "language": req.language,
                "prompt_template_id": req.prompt_template_id,
                "llm_config_id": resolved_profile_id,
                "profile_frozen": True,
                "code_encrypted": encrypt_sensitive_data(req.code),
            },
        )
    await db.commit()
    await db.refresh(analysis)

    if not queue_mode:
        instant_analysis_queue.enqueue(
            InstantAnalysisPayload(
                task_id=analysis.id,
                user_id=current_user.id,
                code=req.code,
                language=req.language,
                prompt_template_id=req.prompt_template_id,
                llm_config_id=resolved_profile_id,
                user_config=user_config,
                profile_frozen=True,
            )
        )

    return _serialize_instant_analysis(analysis, 1, owner=current_user)


def _serialize_instant_analysis(
    analysis: InstantAnalysis, sequence: int, *, owner: User | None = None
) -> dict[str, Any]:
    owner = owner or analysis.user
    return {
        "id": analysis.id,
        "user_id": analysis.user_id,
        "username": owner.username if owner else None,
        "full_name": owner.full_name if owner else None,
        "email": owner.email if owner else None,
        "sequence": sequence,
        "language": analysis.language,
        "issues_count": analysis.issues_count,
        "quality_score": analysis.quality_score,
        "analysis_time": analysis.analysis_time,
        "analysis_result": analysis.analysis_result,
        "created_at": analysis.created_at,
        "status": analysis.status or "completed",
        "error_message": analysis.error_message,
        "started_at": analysis.started_at,
        "completed_at": analysis.completed_at,
        "prompt_template_id": analysis.prompt_template_id,
        "llm_config_id": analysis.llm_config_id,
    }


@router.get("/instant/history", response_model=list[InstantAnalysisResponse])
async def get_instant_analysis_history(
    response: Response,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
    scope: Literal["mine", "all"] | None = None,
    skip: int | None = None,
    limit: int = 100,
) -> Any:
    """
    Get instant analysis history.
    Regular users only see their own records; administrators can view all users' records.
    """
    is_admin = is_system_admin(current_user)
    effective_scope = "all" if is_admin and scope != "mine" else "mine"
    filters = []
    if effective_scope != "all":
        filters.append(InstantAnalysis.user_id == current_user.id)

    total = int((await db.scalar(select(func.count(InstantAnalysis.id)).where(*filters))) or 0)
    active_result = await db.execute(
        select(InstantAnalysis.status, func.count(InstantAnalysis.id))
        .where(*filters, InstantAnalysis.status.in_(ACTIVE_ANALYSIS_STATUSES))
        .group_by(InstantAnalysis.status)
    )
    active_counts = {status: int(count) for status, count in active_result.all()}
    non_deletable_count = int(
        (
            await db.scalar(
                select(func.count(InstantAnalysis.id)).where(
                    *filters,
                    InstantAnalysis.status.not_in(DELETABLE_ANALYSIS_STATUSES),
                )
            )
        )
        or 0
    )
    response.headers["X-Total-Count"] = str(total)
    response.headers["X-Analyzing-Count"] = str(active_counts.get("analyzing", 0))
    response.headers["X-Queued-Count"] = str(active_counts.get("queued", 0))
    response.headers["X-Non-Deletable-Count"] = str(non_deletable_count)

    query = select(InstantAnalysis).options(selectinload(InstantAnalysis.user)).where(*filters)
    capped_limit = max(1, min(limit, 200))
    ordered_query = query.order_by(InstantAnalysis.created_at.desc(), InstantAnalysis.id.desc())

    if skip is not None:
        offset = max(0, skip)
        result = await db.execute(ordered_query.offset(offset).limit(capped_limit))
        rows = list(result.scalars().all())
        return [
            _serialize_instant_analysis(row, offset + index)
            for index, row in enumerate(rows, start=1)
        ]

    result = await db.execute(ordered_query.limit(capped_limit))
    rows = list(result.scalars().all())

    # Active tasks stay visible even when the history page is already full.
    active_query = (
        select(InstantAnalysis)
        .options(selectinload(InstantAnalysis.user))
        .where(InstantAnalysis.status.in_(ACTIVE_ANALYSIS_STATUSES))
    )
    if effective_scope != "all":
        active_query = active_query.where(InstantAnalysis.user_id == current_user.id)
    active_rows = list((await db.execute(active_query)).scalars().all())
    known_ids = {row.id for row in rows}
    rows.extend(row for row in active_rows if row.id not in known_ids)

    def sort_time(value: datetime | None) -> datetime:
        if value is None:
            return datetime.min.replace(tzinfo=UTC)
        return value if value.tzinfo is not None else value.replace(tzinfo=UTC)

    rows.sort(
        key=lambda row: (sort_time(row.created_at), row.id),
        reverse=True,
    )
    return [_serialize_instant_analysis(row, index) for index, row in enumerate(rows, start=1)]


@router.post("/instant/history/{analysis_id}/cancel", response_model=InstantAnalysisResponse)
async def cancel_instant_analysis(
    analysis_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
) -> Any:
    """Stop a queued or running instant analysis owned by the current user."""
    result = await db.execute(
        select(InstantAnalysis)
        .where(InstantAnalysis.id == analysis_id)
        .where(InstantAnalysis.user_id == current_user.id)
        .with_for_update()
    )
    analysis = result.scalar_one_or_none()
    if not analysis:
        raise HTTPException(status_code=404, detail="分析记录不存在")

    if analysis.status in ACTIVE_ANALYSIS_STATUSES:
        queue_mode = is_queue_execution_mode()
        if queue_mode:
            await cancel_queued_jobs(db, analysis.id)
        else:
            instant_analysis_queue.cancel(analysis.id)
        analysis.status = "cancelled"
        analysis.completed_at = datetime.now(UTC)
        await db.commit()
        if queue_mode:
            await publish_control(analysis.id, "cancel")

    return _serialize_instant_analysis(analysis, 0, owner=current_user)


@router.delete("/instant/history/{analysis_id}")
async def delete_instant_analysis(
    analysis_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
) -> Any:
    """
    Delete a specific instant analysis record.
    """
    result = await db.execute(
        select(InstantAnalysis)
        .where(InstantAnalysis.id == analysis_id)
        .where(InstantAnalysis.user_id == current_user.id)
        .with_for_update()
    )
    analysis = result.scalar_one_or_none()

    if not analysis:
        raise HTTPException(status_code=404, detail="分析记录不存在")

    if analysis.status not in DELETABLE_ANALYSIS_STATUSES:
        raise HTTPException(
            status_code=409,
            detail="仅已完成、已停止或已暂停的分析任务可以删除",
        )

    await db.delete(analysis)
    await db.commit()

    return {"message": "删除成功"}


@router.delete("/instant/history")
async def delete_all_instant_analyses(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
) -> Any:
    """
    Delete all instant analysis records for current user.
    """
    from sqlalchemy import delete

    blocking_result = await db.execute(
        select(InstantAnalysis)
        .where(InstantAnalysis.user_id == current_user.id)
        .where(InstantAnalysis.status.not_in(DELETABLE_ANALYSIS_STATUSES))
        .with_for_update()
    )
    if blocking_result.scalars().first() is not None:
        raise HTTPException(
            status_code=409,
            detail="仅当分析记录均为已完成、已停止或已暂停状态时才可清空历史；请先停止排队或分析中的任务",
        )

    await db.execute(delete(InstantAnalysis).where(InstantAnalysis.user_id == current_user.id))
    await db.commit()

    return {"message": "已清空所有历史记录"}


@router.get("/instant/history/{analysis_id}/report/pdf")
async def export_instant_report_pdf(
    analysis_id: str,
    locale: str = "zh",
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
) -> Any:
    """
    Export instant analysis report as PDF by analysis ID.
    """
    from fastapi.responses import Response

    from app.services.report_generator import ReportGenerator

    # 获取即时分析记录（管理员可查看全局记录）
    result = await db.execute(select(InstantAnalysis).where(InstantAnalysis.id == analysis_id))
    analysis = result.scalar_one_or_none()

    if (
        not analysis
        or analysis.status != "completed"
        or (analysis.user_id != current_user.id and not is_system_admin(current_user))
    ):
        raise HTTPException(status_code=404, detail="分析记录不存在")

    # 解析分析结果
    try:
        analysis_result = json.loads(analysis.analysis_result) if analysis.analysis_result else {}
    except json.JSONDecodeError:
        analysis_result = {}

    # 生成 PDF
    pdf_bytes = ReportGenerator.generate_instant_report(
        analysis_result, analysis.language, analysis.analysis_time, locale=locale
    )

    # 返回 PDF 文件
    filename = build_report_filename(
        subject=f"instant-analysis-{analysis.language}",
        locale=locale,
        extension="pdf",
        moment=analysis.created_at,
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": filename.content_disposition()},
    )
