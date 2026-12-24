import asyncio
import json
import os
import shutil
import tempfile
import zipfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    Form,
    HTTPException,
    Response,
    UploadFile,
)
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.exc import InvalidRequestError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy.orm import selectinload

from app.api import deps
from app.core.config import is_queue_execution_mode, settings
from app.core.encryption import encrypt_sensitive_data
from app.core.permissions import (
    ProjectPermission,
    is_system_admin,
    require_project_permission,
    user_has_project_permission_by_id,
)
from app.db.session import AsyncSessionLocal, get_db
from app.models.analysis import InstantAnalysis
from app.models.audit import AuditTask
from app.models.project import Project
from app.models.task_job import TaskJobKind, TaskJobPriority
from app.models.user import User
from app.services.archive import MAX_ARCHIVE_BYTES, ArchiveError, extract_zip
from app.services.instant_analysis import (
    ACTIVE_ANALYSIS_STATUSES,
    InstantAnalysisPayload,
    instant_analysis_queue,
)
from app.services.llm.config_profiles import LLMConfigAccessError, load_user_config_dict
from app.services.llm.service import LLMService
from app.services.realtime import publish_control
from app.services.scanner import (
    ScanInputError,
    analyze_scan_file,
    get_analysis_config,
    is_text_file,
    record_scan_failure,
    run_file_scan,
    should_exclude,
    task_control,
)
from app.services.task_queue import cancel_queued_jobs, enqueue_job
from app.services.zip_storage import is_valid_project_id, load_project_zip, save_project_zip
from app.utils.async_utils import prepare_in_thread

router = APIRouter()


def normalize_path(path: str) -> str:
    r"""
    统一路径分隔符为正斜杠，确保跨平台兼容性
    Windows 使用反斜杠 (\)，Unix/Mac 使用正斜杠 (/)
    统一转换为正斜杠以保证一致性
    """
    return path.replace("\\", "/")


def _read_zip_text(path, *, cancel_check):
    if cancel_check():
        raise asyncio.CancelledError
    return path.read_text(errors="replace")


def _zip_issue_fields(issue, _lines, _line):
    return {
        "message": issue.get("title", "Issue"),
        "description": issue.get("description"),
        "code_snippet": issue.get("code_snippet"),
        "ai_explanation": json.dumps(issue["xai"]) if issue.get("xai") else None,
    }


async def process_zip_task(
    task_id: str, file_path: str, db_session_factory, user_config: dict = None
):
    """后台ZIP文件处理任务"""
    async with db_session_factory() as db:
        task = await db.get(AuditTask, task_id, with_for_update=True)
        if not task or task.status != "pending":
            return

        task_control.start_task(task_id)
        extract_dir = None
        llm_service = None
        try:
            task.status = "running"
            task.started_at = datetime.now(UTC)
            await db.commit()

            # A queued task may outlive its creator's access or the original attachment.
            project = await db.get(Project, task.project_id, with_for_update={"read": True})
            if project is None:
                raise ScanInputError("无权读取此项目的 ZIP 文件")
            allowed, _ = await user_has_project_permission_by_id(
                db, project, task.created_by, ProjectPermission.SCAN
            )
            if not allowed:
                raise ScanInputError("无权读取此项目的 ZIP 文件")
            file_path = await load_project_zip(project.id, owner_id=project.owner_id)
            if not file_path:
                raise ScanInputError("项目没有已存储的 ZIP 文件")

            llm_service = LLMService(user_config=user_config or {})
            extract_dir = Path(tempfile.mkdtemp(prefix="deepaudit-zip-"))

            with zipfile.ZipFile(file_path, "r") as zip_ref:
                await prepare_in_thread(
                    extract_zip,
                    zip_ref,
                    str(extract_dir),
                    cancel_check=lambda: task_control.is_cancelled(task_id),
                )

            # 获取用户自定义排除模式
            scan_config = (user_config or {}).get("scan_config", {})
            custom_exclude_patterns = scan_config.get("exclude_patterns", [])

            # Find files
            files_to_scan = []
            for root, dirs, files in os.walk(extract_dir):
                # 排除常见非代码目录
                dirs[:] = [
                    d
                    for d in dirs
                    if d not in ["node_modules", "__pycache__", ".git", "dist", "build", "vendor"]
                ]

                for file in files:
                    full_path = Path(root) / file
                    # 统一使用正斜杠，确保跨平台兼容性
                    rel_path = normalize_path(str(full_path.relative_to(extract_dir)))

                    # 检查文件类型和排除规则（包含用户自定义排除模式）
                    if is_text_file(rel_path) and not should_exclude(
                        rel_path, custom_exclude_patterns
                    ):
                        try:
                            if full_path.stat().st_size <= settings.MAX_FILE_SIZE_BYTES:
                                files_to_scan.append({"path": rel_path, "source": full_path})
                        except Exception:
                            pass

            # 获取分析配置（优先使用用户配置）
            analysis_config = get_analysis_config(user_config)
            max_analyze_files = analysis_config["max_analyze_files"]

            # 限制文件数量
            # 如果指定了特定文件，则只分析这些文件
            target_files = scan_config.get("file_paths", [])
            if target_files:
                # 统一目标文件路径的分隔符，确保匹配一致性
                normalized_targets = {normalize_path(p) for p in target_files}
                print(f"🎯 ZIP任务: 指定分析 {len(normalized_targets)} 个文件")
                files_to_scan = [f for f in files_to_scan if f["path"] in normalized_targets]
            elif max_analyze_files > 0:
                files_to_scan = files_to_scan[:max_analyze_files]

            if not files_to_scan:
                raise ScanInputError("压缩包中没有符合扫描条件的文件")
            task.total_files = len(files_to_scan)
            await db.commit()

            async def load_content(file_info):
                return await prepare_in_thread(_read_zip_text, file_info["source"])

            await run_file_scan(
                db,
                task,
                files_to_scan,
                analysis_config,
                llm_service,
                scan_config,
                load_content=load_content,
                analyze_file=analyze_scan_file,
                issue_fields=_zip_issue_fields,
            )

        except asyncio.CancelledError:
            if not task_control.is_cancelled(task_id):
                raise
        except Exception as e:
            if task_control.is_cancelled(task_id):
                return
            print(f"❌ ZIP扫描失败: {e}")
            await db.rollback()
            if task_control.is_cancelled(task_id):
                return
            try:
                await db.refresh(task, with_for_update=True)
            except InvalidRequestError:
                return
            if task.status == "cancelled":
                return
            record_scan_failure(
                task,
                str(e)
                if isinstance(e, (ArchiveError, ScanInputError))
                else f"ZIP 扫描中止（{type(e).__name__}）",
            )
            task.status = "failed"
            task.completed_at = datetime.now(UTC)
            await db.commit()
        finally:
            if llm_service is not None:
                try:
                    await llm_service.close()
                except Exception:
                    pass
            task_control.cleanup_task(task_id)
            # Cleanup - 只清理解压目录，不删除源ZIP文件（已持久化存储）
            if extract_dir is not None and extract_dir.exists():
                shutil.rmtree(extract_dir)


@router.post("/upload-zip")
async def scan_zip(
    background_tasks: BackgroundTasks,
    project_id: str = Form(...),
    file: UploadFile = File(...),
    scan_config: str | None = Form(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
) -> Any:
    """
    Upload and scan a ZIP file.
    上传ZIP文件并启动扫描，同时将ZIP文件保存到持久化存储
    """
    if not is_valid_project_id(project_id):
        raise HTTPException(status_code=400, detail="无效的项目 ID")
    project, _ = await require_project_permission(
        db,
        project_id,
        current_user,
        ProjectPermission.MANAGE_SOURCE,
        for_update=True,
        detail="无权操作此项目",
    )

    # Validate file
    if not file.filename.lower().endswith(".zip"):
        raise HTTPException(status_code=400, detail="请上传ZIP格式文件")

    with tempfile.TemporaryDirectory(prefix="deepaudit-upload-") as upload_dir:
        upload_path = Path(upload_dir) / "upload.zip"
        received = 0
        with upload_path.open("wb") as buffer:
            while chunk := await file.read(64 * 1024):
                received += len(chunk)
                if received > MAX_ARCHIVE_BYTES:
                    raise HTTPException(status_code=400, detail="文件大小不能超过500MB")
                buffer.write(chunk)
        await save_project_zip(
            project_id, str(upload_path), file.filename, owner_id=project.owner_id
        )

    stored_zip_path = await load_project_zip(project_id, owner_id=project.owner_id)
    if stored_zip_path is None:
        raise HTTPException(status_code=500, detail="无法读取已保存的ZIP文件")

    # Parse scan_config if provided
    parsed_scan_config = {}
    if scan_config:
        try:
            parsed_scan_config = json.loads(scan_config)
        except json.JSONDecodeError:
            pass
    llm_config_id = parsed_scan_config.get("llm_config_id")

    # 获取用户配置（校验所选模型配置）
    user_config = await get_user_config_dict(db, current_user.id, llm_config_id)

    # Create Task
    task = AuditTask(
        project_id=project_id,
        created_by=current_user.id,
        task_type="zip_upload",
        status="pending",
        scan_config=scan_config if scan_config else "{}",
    )
    queue_mode = is_queue_execution_mode()
    db.add(task)
    await db.flush()
    if queue_mode:
        enqueue_job(
            db,
            kind=TaskJobKind.FAST_SCAN,
            task_id=task.id,
            payload={},
            priority=TaskJobPriority.FAST_SCAN,
        )
    await db.commit()
    await db.refresh(task)

    # 将扫描配置注入到 user_config 中（包括规则集、提示词模板和排除模式）
    if parsed_scan_config:
        user_config["scan_config"] = {
            "file_paths": parsed_scan_config.get("file_paths", []),
            "exclude_patterns": parsed_scan_config.get("exclude_patterns", []),
            "rule_set_id": parsed_scan_config.get("rule_set_id"),
            "prompt_template_id": parsed_scan_config.get("prompt_template_id"),
        }

    # Trigger Background Task - 使用持久化存储的文件路径
    if not queue_mode:
        background_tasks.add_task(
            process_zip_task, task.id, stored_zip_path, AsyncSessionLocal, user_config
        )

    return {"task_id": task.id, "status": "queued"}


class ScanRequest(BaseModel):
    file_paths: list[str] | None = None
    full_scan: bool = True
    exclude_patterns: list[str] | None = None
    rule_set_id: str | None = None
    prompt_template_id: str | None = None
    llm_config_id: str | None = None


@router.post("/scan-stored-zip")
async def scan_stored_zip(
    project_id: str,
    background_tasks: BackgroundTasks,
    scan_request: ScanRequest | None = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_user),
) -> Any:
    """
    使用已存储的ZIP文件启动扫描（无需重新上传）
    """
    project, _ = await require_project_permission(
        db, project_id, current_user, ProjectPermission.SCAN, detail="无权操作此项目"
    )

    # 检查是否有存储的ZIP文件
    stored_zip_path = await load_project_zip(project_id, owner_id=project.owner_id)
    if not stored_zip_path:
        raise HTTPException(status_code=400, detail="项目没有已存储的ZIP文件，请先上传")

    llm_config_id = scan_request.llm_config_id if scan_request else None

    # 获取用户配置（校验所选模型配置）
    user_config = await get_user_config_dict(db, current_user.id, llm_config_id)

    # Create Task
    task = AuditTask(
        project_id=project_id,
        created_by=current_user.id,
        task_type="zip_upload",
        status="pending",
        scan_config=json.dumps(scan_request.dict()) if scan_request else "{}",
    )
    queue_mode = is_queue_execution_mode()
    db.add(task)
    await db.flush()
    if queue_mode:
        enqueue_job(
            db,
            kind=TaskJobKind.FAST_SCAN,
            task_id=task.id,
            payload={},
            priority=TaskJobPriority.FAST_SCAN,
        )
    await db.commit()
    await db.refresh(task)

    # 将扫描配置注入到 user_config 中（包括规则集、提示词模板和排除模式）
    if scan_request:
        user_config["scan_config"] = {
            "file_paths": scan_request.file_paths or [],
            "exclude_patterns": scan_request.exclude_patterns or [],
            "rule_set_id": scan_request.rule_set_id,
            "prompt_template_id": scan_request.prompt_template_id,
        }

    # Trigger Background Task
    if not queue_mode:
        background_tasks.add_task(
            process_zip_task, task.id, stored_zip_path, AsyncSessionLocal, user_config
        )

    return {"task_id": task.id, "status": "queued"}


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

    user_config = await get_user_config_dict(db, current_user.id, req.llm_config_id)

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
        llm_config_id=req.llm_config_id,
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
            payload={
                "user_id": current_user.id,
                "language": req.language,
                "prompt_template_id": req.prompt_template_id,
                "llm_config_id": req.llm_config_id,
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
                llm_config_id=req.llm_config_id,
                user_config=user_config,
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
    response.headers["X-Total-Count"] = str(total)
    response.headers["X-Analyzing-Count"] = str(active_counts.get("analyzing", 0))
    response.headers["X-Queued-Count"] = str(active_counts.get("queued", 0))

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

    if analysis.status == "analyzing":
        raise HTTPException(
            status_code=409,
            detail="分析中的任务不能直接删除，请先停止分析或等待分析结束",
        )

    if analysis.status in ACTIVE_ANALYSIS_STATUSES:
        if is_queue_execution_mode():
            await cancel_queued_jobs(db, analysis.id)
        else:
            instant_analysis_queue.cancel(analysis.id)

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

    active_result = await db.execute(
        select(InstantAnalysis)
        .where(InstantAnalysis.user_id == current_user.id)
        .where(InstantAnalysis.status.in_(ACTIVE_ANALYSIS_STATUSES))
        .with_for_update()
    )
    active_records = list(active_result.scalars().all())
    if any(record.status == "analyzing" for record in active_records):
        raise HTTPException(
            status_code=409,
            detail="存在分析中的任务，请先停止分析或等待分析结束后再清空历史记录",
        )

    queue_mode = is_queue_execution_mode()
    for record in active_records:
        if queue_mode:
            await cancel_queued_jobs(db, record.id)
        else:
            instant_analysis_queue.cancel(record.id)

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
    filename = f"instant-analysis-{analysis.language}-{analysis.id[:8]}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
