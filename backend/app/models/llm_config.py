"""LLM configuration profiles owned by users and optionally shared publicly."""

import uuid

from sqlalchemy import Boolean, Column, DateTime, ForeignKey, String, Text
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.db.base import Base


class LLMConfigProfile(Base):
    """A saved LLM configuration that can be private or shared with all users."""

    __tablename__ = "llm_configs"

    id = Column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    owner_id = Column(
        String, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name = Column(String(100), nullable=False)
    llm_config = Column(Text, default="{}", nullable=False)
    is_enabled = Column(Boolean, default=True, nullable=False, server_default="1")
    is_public = Column(Boolean, default=False, nullable=False, server_default="0")
    is_default = Column(Boolean, default=False, nullable=False, server_default="0")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    owner = relationship("User")
