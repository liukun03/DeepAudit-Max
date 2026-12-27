"""Log center REST API (administrators only)."""

from __future__ import annotations

import csv
import io
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import deps
from app.db.session import get_db
from app.models.log_entry import LogEntry
from app.schemas.log_entry import LogEntryListResponse, LogEntryResponse, LogStatsResponse
from app.services.log_center import build_export_rows

router = APIRouter(dependencies=[Depends(deps.get_current_admin)])

_EXPORT_LIMIT = 10000


def _normalize_datetime(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _filter_conditions(
    *,
    category: str | None,
    level: str | None,
    module: str | None,
    success: bool | None,
    search: str | None,
    start: datetime | None,
    end: datetime | None,
) -> list[Any]:
    conditions: list[Any] = []
    if category:
        conditions.append(LogEntry.category == category.strip())
    if level:
        conditions.append(LogEntry.level == level.strip())
    if module:
        conditions.append(LogEntry.module == module.strip())
    if success is not None:
        conditions.append(LogEntry.success.is_(success))
    if start is not None:
        conditions.append(LogEntry.created_at >= _normalize_datetime(start))
    if end is not None:
        conditions.append(LogEntry.created_at <= _normalize_datetime(end))
    if search and search.strip():
        term = f"%{search.strip()}%"
        conditions.append(
            or_(
                LogEntry.username.ilike(term),
                LogEntry.action.ilike(term),
                LogEntry.module.ilike(term),
                LogEntry.path.ilike(term),
                LogEntry.resource_id.ilike(term),
                LogEntry.ip_address.ilike(term),
                LogEntry.detail.ilike(term),
            )
        )
    return conditions


@router.get("", response_model=LogEntryListResponse)
async def list_logs(
    category: str | None = Query(None, description="日志类别: operation/auth/task/system/security"),
    level: str | None = Query(None, description="级别: info/warning/error/critical"),
    module: str | None = Query(None, description="模块"),
    success: bool | None = Query(None, description="是否成功"),
    search: str | None = Query(None, description="搜索用户、动作、路径、资源或 IP"),
    start: datetime | None = Query(None, description="开始时间"),
    end: datetime | None = Query(None, description="结束时间"),
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
) -> LogEntryListResponse:
    conditions = _filter_conditions(
        category=category,
        level=level,
        module=module,
        success=success,
        search=search,
        start=start,
        end=end,
    )
    total = await db.scalar(select(func.count()).select_from(LogEntry).where(*conditions)) or 0
    rows = (
        await db.scalars(
            select(LogEntry)
            .where(*conditions)
            .order_by(LogEntry.created_at.desc(), LogEntry.id.desc())
            .offset(skip)
            .limit(limit)
        )
    ).all()
    return LogEntryListResponse(
        items=[LogEntryResponse.model_validate(item) for item in rows],
        total=int(total),
        skip=skip,
        limit=limit,
    )


@router.get("/stats", response_model=LogStatsResponse)
async def log_stats(db: AsyncSession = Depends(get_db)) -> LogStatsResponse:
    cutoff = datetime.now(UTC) - timedelta(hours=24)
    total = await db.scalar(select(func.count()).select_from(LogEntry)) or 0
    last_24h = (
        await db.scalar(
            select(func.count()).select_from(LogEntry).where(LogEntry.created_at >= cutoff)
        )
        or 0
    )
    errors = (
        await db.scalar(
            select(func.count())
            .select_from(LogEntry)
            .where(LogEntry.level.in_(("error", "critical")))
        )
        or 0
    )
    active_users = (
        await db.scalar(
            select(func.count(func.distinct(LogEntry.user_id))).where(
                LogEntry.created_at >= cutoff, LogEntry.user_id.is_not(None)
            )
        )
        or 0
    )
    category_rows = (
        await db.execute(select(LogEntry.category, func.count()).group_by(LogEntry.category))
    ).all()
    return LogStatsResponse(
        total=int(total),
        last_24h=int(last_24h),
        errors=int(errors),
        active_users_24h=int(active_users),
        by_category={str(category): int(count) for category, count in category_rows},
    )


@router.get("/export")
async def export_logs(
    category: str | None = Query(None),
    level: str | None = Query(None),
    module: str | None = Query(None),
    success: bool | None = Query(None),
    search: str | None = Query(None),
    start: datetime | None = Query(None),
    end: datetime | None = Query(None),
    format: str = Query("csv", pattern="^(csv|json)$"),
    db: AsyncSession = Depends(get_db),
) -> Response:
    conditions = _filter_conditions(
        category=category,
        level=level,
        module=module,
        success=success,
        search=search,
        start=start,
        end=end,
    )
    rows = (
        await db.scalars(
            select(LogEntry)
            .where(*conditions)
            .order_by(LogEntry.created_at.desc(), LogEntry.id.desc())
            .limit(_EXPORT_LIMIT)
        )
    ).all()
    timestamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
    if format == "json":
        payload = LogEntryListResponse(
            items=[LogEntryResponse.model_validate(item) for item in rows],
            total=len(rows),
            skip=0,
            limit=len(rows),
        ).model_dump_json()
        return Response(
            content=payload,
            media_type="application/json; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="log-center-{timestamp}.json"'},
        )
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerows(build_export_rows(list(rows)))
    return Response(
        content=("\ufeff" + buffer.getvalue()).encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="log-center-{timestamp}.csv"'},
    )
