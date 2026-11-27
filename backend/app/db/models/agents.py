from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, Timestamps, UUIDPrimaryKey, pg_enum
from app.db.enums import AgentStatus, ToolPermission


class Agent(UUIDPrimaryKey, Timestamps, Base):
    __tablename__ = "agents"

    workspace_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False)
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))

    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str] = mapped_column(String(1000), nullable=False, default="")
    icon: Mapped[str] = mapped_column(String(32), nullable=False, default="bot")
    color: Mapped[str] = mapped_column(String(32), nullable=False, default="violet")
    system_prompt: Mapped[str] = mapped_column(Text, nullable=False, default="")
    instructions: Mapped[str] = mapped_column(Text, nullable=False, default="")
    status: Mapped[AgentStatus] = mapped_column(pg_enum(AgentStatus, "agent_status"), nullable=False, default=AgentStatus.IDLE)

    # LLM configuration
    llm_provider_id: Mapped[str] = mapped_column(String(32), ForeignKey("llm_providers.id"), nullable=False)
    llm_model: Mapped[str] = mapped_column(String(120), nullable=False)
    credential_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("llm_credentials.id", ondelete="SET NULL"))
    temperature: Mapped[float] = mapped_column(Float, nullable=False, default=0.2)
    max_tokens: Mapped[int | None] = mapped_column(Integer)
    max_steps: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    max_token_budget: Mapped[int | None] = mapped_column(Integer)

    #: Validated by `schemas.agents.BrowserConfig`.
    browser_config: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    require_approval_for_sensitive_actions: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    last_execution_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    tool_permissions: Mapped[list[AgentToolPermission]] = relationship(
        back_populates="agent", cascade="all, delete-orphan", lazy="selectin", order_by="AgentToolPermission.tool"
    )

    __table_args__ = (
        Index("ix_agents_workspace_status", "workspace_id", "status"),
        Index("ix_agents_workspace_created", "workspace_id", "created_at"),
    )

    @property
    def allowed_tools(self) -> set[ToolPermission]:
        return {p.tool for p in self.tool_permissions if p.allowed}


class AgentToolPermission(UUIDPrimaryKey, Base):
    __tablename__ = "agent_tool_permissions"

    agent_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("agents.id", ondelete="CASCADE"), nullable=False, index=True)
    tool: Mapped[ToolPermission] = mapped_column(pg_enum(ToolPermission, "tool_permission"), nullable=False)
    allowed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    agent: Mapped[Agent] = relationship(back_populates="tool_permissions")

    __table_args__ = (UniqueConstraint("agent_id", "tool"),)
