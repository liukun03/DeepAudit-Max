"""Unified log center entries for operation, auth, task, system and security events."""

import uuid

from sqlalchemy import Boolean, Column, DateTime, Index, Integer, String, Text
from sqlalchemy.sql import func

from app.db.base import Base

LOG_CATEGORIES = ("operation", "auth", "task", "model", "sandbox", "system", "security")
LOG_LEVELS = ("info", "warning", "error", "critical")


class LogEntry(Base):
    __tablename__ = "log_entries"
    __table_args__ = (
        Index("ix_log_entries_category_created_at", "category", "created_at"),
        Index("ix_log_entries_level_created_at", "level", "created_at"),
    )

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    category = Column(String(32), nullable=False, default="operation", index=True)
    level = Column(String(16), nullable=False, default="info", index=True)
    success = Column(Boolean, nullable=False, default=True)
    user_id = Column(String(36), nullable=True, index=True)
    username = Column(String(150), nullable=True, index=True)
    module = Column(String(64), nullable=True, index=True)
    action = Column(String(160), nullable=False, index=True)
    resource_type = Column(String(64), nullable=True)
    resource_id = Column(String(160), nullable=True, index=True)
    status_code = Column(Integer, nullable=True)
    method = Column(String(10), nullable=True)
    path = Column(String(500), nullable=True)
    ip_address = Column(String(64), nullable=True)
    user_agent = Column(String(500), nullable=True)
    duration_ms = Column(Integer, nullable=True)
    detail = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), index=True)
