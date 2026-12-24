import uuid

from sqlalchemy import Column, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.db.base import Base


class InstantAnalysis(Base):
    __tablename__ = "instant_analyses"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id = Column(
        String, ForeignKey("users.id"), nullable=True
    )  # Can be anonymous? Logic says usually logged in, but localDB allowed check.

    language = Column(String, nullable=False)
    code_content = Column(Text, default="")
    analysis_result = Column(Text, default="{}")
    issues_count = Column(Integer, default=0)
    quality_score = Column(Float, default=0.0)
    analysis_time = Column(Float, default=0.0)

    # Existing rows represent completed analyses. New tasks explicitly enter as queued.
    status = Column(
        String(20),
        nullable=False,
        default="completed",
        server_default="completed",
        index=True,
    )
    error_message = Column(Text, nullable=True)
    started_at = Column(DateTime(timezone=True), nullable=True)
    completed_at = Column(DateTime(timezone=True), nullable=True)
    prompt_template_id = Column(String, nullable=True)
    llm_config_id = Column(String, nullable=True)

    created_at = Column(DateTime(timezone=True), server_default=func.now())

    # Relationships
    user = relationship("User", backref="instant_analyses")
