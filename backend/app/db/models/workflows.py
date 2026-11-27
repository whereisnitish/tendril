from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, Timestamps, UUIDPrimaryKey, pg_enum
from app.db.enums import OutputFormat, WorkflowEdgeKind, WorkflowExecutionStatus, WorkflowStatus


class Workflow(UUIDPrimaryKey, Timestamps, Base):
    __tablename__ = "workflows"

    workspace_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False)
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str] = mapped_column(String(2000), nullable=False, default="")
    status: Mapped[WorkflowStatus] = mapped_column(pg_enum(WorkflowStatus, "workflow_status"), nullable=False, default=WorkflowStatus.DRAFT)
    #: Execution configuration: {"stopOnFailure": bool, "maxNodeRuns": int, ...}
    config: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    #: JSON Schema for the workflow's run input.
    input_schema: Mapped[dict[str, Any] | None] = mapped_column(JSONB)

    nodes: Mapped[list[WorkflowNode]] = relationship(cascade="all, delete-orphan", lazy="selectin", order_by="WorkflowNode.position")
    edges: Mapped[list[WorkflowEdge]] = relationship(cascade="all, delete-orphan", lazy="selectin")

    __table_args__ = (Index("ix_workflows_workspace_created", "workspace_id", "created_at"),)


class WorkflowNode(UUIDPrimaryKey, Base):
    __tablename__ = "workflow_nodes"

    workflow_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("workflows.id", ondelete="CASCADE"), nullable=False, index=True)
    key: Mapped[str] = mapped_column(String(64), nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    agent_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("agents.id", ondelete="RESTRICT"), nullable=False)
    instructions: Mapped[str] = mapped_column(Text, nullable=False)
    target_url: Mapped[str | None] = mapped_column(String(2048))
    #: {"var_name": "$.input.x" | "$.nodes.<key>.output.data.items" | literal}
    input_mapping: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    output_format: Mapped[OutputFormat] = mapped_column(pg_enum(OutputFormat, "output_format"), nullable=False, default=OutputFormat.JSON)
    output_schema: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    timeout_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=900)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    __table_args__ = (UniqueConstraint("workflow_id", "key"),)


class WorkflowEdge(UUIDPrimaryKey, Base):
    __tablename__ = "workflow_edges"

    workflow_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("workflows.id", ondelete="CASCADE"), nullable=False, index=True)
    source_node_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("workflow_nodes.id", ondelete="CASCADE"), nullable=False)
    target_node_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("workflow_nodes.id", ondelete="CASCADE"), nullable=False)
    kind: Mapped[WorkflowEdgeKind] = mapped_column(pg_enum(WorkflowEdgeKind, "workflow_edge_kind"), nullable=False, default=WorkflowEdgeKind.SEQUENTIAL)
    #: For conditional edges: {"path": "$.output.data.count", "op": "gt", "value": 0}
    condition: Mapped[dict[str, Any] | None] = mapped_column(JSONB)

    __table_args__ = (UniqueConstraint("source_node_id", "target_node_id"),)


class WorkflowExecution(UUIDPrimaryKey, Timestamps, Base):
    __tablename__ = "workflow_executions"

    workspace_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False)
    workflow_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("workflows.id", ondelete="CASCADE"), nullable=False)
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))
    status: Mapped[WorkflowExecutionStatus] = mapped_column(pg_enum(WorkflowExecutionStatus, "workflow_execution_status"), nullable=False, default=WorkflowExecutionStatus.QUEUED)
    input: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    #: {"<node_key>": {"executionId", "status", "output"}}
    node_results: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    path: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    current_node_key: Mapped[str | None] = mapped_column(String(64))
    idempotency_key: Mapped[str | None] = mapped_column(String(128))
    celery_task_id: Mapped[str | None] = mapped_column(String(64))
    error_message: Mapped[str | None] = mapped_column(Text)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        Index("ix_workflow_executions_workspace_created", "workspace_id", "created_at"),
        Index("ix_workflow_executions_workflow", "workflow_id", "created_at"),
        UniqueConstraint("workspace_id", "idempotency_key", name="uq_workflow_executions_workspace_idempotency"),
    )
