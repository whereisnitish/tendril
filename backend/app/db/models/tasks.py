from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, Timestamps, UUIDPrimaryKey, pg_enum
from app.db.enums import OutputFormat, TaskPriority, TaskStatus


class Task(UUIDPrimaryKey, Timestamps, Base):
    __tablename__ = "tasks"

    workspace_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False)
    agent_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("agents.id", ondelete="RESTRICT"), nullable=False)
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))

    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(String(2000), nullable=False, default="")
    instructions: Mapped[str] = mapped_column(Text, nullable=False)
    target_url: Mapped[str | None] = mapped_column(String(2048))
    priority: Mapped[TaskPriority] = mapped_column(pg_enum(TaskPriority, "task_priority"), nullable=False, default=TaskPriority.MEDIUM)
    max_retries: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    timeout_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=900)
    output_format: Mapped[OutputFormat] = mapped_column(pg_enum(OutputFormat, "output_format"), nullable=False, default=OutputFormat.TEXT)
    #: JSON Schema the final output must satisfy (for `structured`).
    output_schema: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    scheduled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[TaskStatus] = mapped_column(pg_enum(TaskStatus, "task_status"), nullable=False, default=TaskStatus.DRAFT)
    idempotency_key: Mapped[str | None] = mapped_column(String(128))
    last_execution_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))

    inputs: Mapped[list[TaskInput]] = relationship(
        back_populates="task", cascade="all, delete-orphan", lazy="selectin", order_by="TaskInput.position"
    )

    __table_args__ = (
        Index("ix_tasks_workspace_status", "workspace_id", "status"),
        Index("ix_tasks_workspace_created", "workspace_id", "created_at"),
        Index("ix_tasks_agent", "agent_id"),
        Index("ix_tasks_scheduled", "scheduled_at", postgresql_where="scheduled_at IS NOT NULL"),
        UniqueConstraint("workspace_id", "idempotency_key", name="uq_tasks_workspace_idempotency"),
    )


class TaskInput(UUIDPrimaryKey, Base):
    __tablename__ = "task_inputs"

    task_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False, index=True)
    key: Mapped[str] = mapped_column(String(64), nullable=False)
    value: Mapped[str] = mapped_column(Text, nullable=False, default="")
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    task: Mapped[Task] = relationship(back_populates="inputs")

    __table_args__ = (UniqueConstraint("task_id", "key"),)
