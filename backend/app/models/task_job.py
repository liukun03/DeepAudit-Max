"""Durable task execution queue shared by the API and Worker processes."""

import uuid
from datetime import UTC, datetime

from sqlalchemy import JSON, Column, DateTime, Index, Integer, String, Text, func, text

from app.db.base import Base


class TaskJobKind:
    AGENT_AUDIT = "agent_audit"
    FILE_SCAN = "file_scan"
    INSTANT_ANALYSIS = "instant_analysis"


class TaskJobPriority:
    AGENT_AUDIT = 0
    FILE_SCAN = 10
    INSTANT_ANALYSIS = 20


class TaskJobStatus:
    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    CANCELLED = "cancelled"

    ACTIVE = (QUEUED, RUNNING)
    TERMINAL = (SUCCEEDED, FAILED, CANCELLED)


class TaskJob(Base):
    __tablename__ = "task_jobs"
    __table_args__ = (
        Index("ix_task_jobs_claim", "status", "priority", "available_at", "created_at"),
        Index(
            "uq_task_jobs_running_resource_slot",
            "resource_key",
            "resource_slot",
            unique=True,
            postgresql_where=text("status = 'running'"),
            sqlite_where=text("status = 'running'"),
        ),
    )

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    kind = Column(String(40), nullable=False, index=True)
    task_id = Column(String(36), nullable=False, index=True)
    payload = Column(JSON, nullable=True)
    resource_key = Column(String(255), nullable=True)
    resource_slot = Column(Integer, nullable=True)
    status = Column(
        String(20),
        nullable=False,
        default=TaskJobStatus.QUEUED,
        server_default=TaskJobStatus.QUEUED,
        index=True,
    )
    priority = Column(Integer, nullable=False, default=0, server_default="0")
    attempts = Column(Integer, nullable=False, default=0, server_default="0")
    available_at = Column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(UTC),
        server_default=func.now(),
    )
    lease_owner = Column(String(100), nullable=True)
    lease_expires_at = Column(DateTime(timezone=True), nullable=True)
    last_error = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())
    finished_at = Column(DateTime(timezone=True), nullable=True)

    def __repr__(self) -> str:
        return f"<TaskJob {self.kind} {self.task_id} {self.status}>"
