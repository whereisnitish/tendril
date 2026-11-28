from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, Timestamps, UUIDPrimaryKey, pg_enum
from app.db.enums import BrowserSessionStatus


class BrowserSession(UUIDPrimaryKey, Timestamps, Base):
    """The isolated browser (container) attached to one execution.

    Chat runs keep their browser open afterwards (`status=idle`, `idle_until` set) so the
    next message in the same conversation can continue on the same pages. That next run
    gets its own session row pointing at the same container; the idle row is closed.
    """

    __tablename__ = "browser_sessions"

    workspace_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False)
    execution_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("executions.id", ondelete="CASCADE"), nullable=False, unique=True)
    agent_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("agents.id", ondelete="SET NULL"))
    status: Mapped[BrowserSessionStatus] = mapped_column(pg_enum(BrowserSessionStatus, "browser_session_status"), nullable=False, default=BrowserSessionStatus.STARTING)
    runtime: Mapped[str] = mapped_column(String(32), nullable=False, default="playwright_mcp")
    container_id: Mapped[str | None] = mapped_column(String(80))
    container_name: Mapped[str | None] = mapped_column(String(80))
    #: Internal URLs (never returned to clients).
    mcp_url: Mapped[str | None] = mapped_column(String(300))
    novnc_view_url: Mapped[str | None] = mapped_column(String(300))
    novnc_control_url: Mapped[str | None] = mapped_column(String(300))
    browser: Mapped[str] = mapped_column(String(16), nullable=False, default="chromium")
    headless: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    viewport: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    profile_volume: Mapped[str | None] = mapped_column(String(120))
    current_url: Mapped[str | None] = mapped_column(String(2048))
    page_title: Mapped[str | None] = mapped_column(String(500))
    takeover_by_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    error: Mapped[str | None] = mapped_column(Text)
    #: The chat this browser belongs to (chat runs only).
    conversation_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("conversations.id", ondelete="SET NULL"))
    #: Set while the browser is kept open after a chat run: closed when this passes.
    idle_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        Index("ix_browser_sessions_workspace_status", "workspace_id", "status"),
        Index("ix_browser_sessions_workspace_created", "workspace_id", "created_at"),
        Index("ix_browser_sessions_conversation_status", "conversation_id", "status"),
    )
