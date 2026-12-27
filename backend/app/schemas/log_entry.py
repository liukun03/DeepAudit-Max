"""Log center API schemas."""

from datetime import datetime

from pydantic import BaseModel, Field


class LogEntryResponse(BaseModel):
    id: str
    category: str
    level: str
    success: bool
    user_id: str | None = None
    username: str | None = None
    module: str | None = None
    action: str
    resource_type: str | None = None
    resource_id: str | None = None
    status_code: int | None = None
    method: str | None = None
    path: str | None = None
    ip_address: str | None = None
    user_agent: str | None = None
    duration_ms: int | None = None
    detail: str | None = None
    created_at: datetime | None = None

    class Config:
        from_attributes = True


class LogEntryListResponse(BaseModel):
    items: list[LogEntryResponse]
    total: int
    skip: int
    limit: int


class LogStatsResponse(BaseModel):
    total: int = 0
    last_24h: int = 0
    errors: int = 0
    active_users_24h: int = 0
    by_category: dict[str, int] = Field(default_factory=dict)
