from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any, Literal

from pydantic import Field

from app.db.enums import ArtifactKind, ExecutionStatus, ExecutionTrigger, LogLevel
from app.schemas.common import CamelModel


class ExecutionOut(CamelModel):
    id: uuid.UUID
    task_id: uuid.UUID
    agent_id: uuid.UUID
    workflow_execution_id: uuid.UUID | None
    retry_of_id: uuid.UUID | None
    attempt: int
    status: ExecutionStatus
    trigger: ExecutionTrigger
    queued_at: datetime | None
    started_at: datetime | None
    completed_at: datetime | None
    duration_ms: int | None
    total_steps: int
    input_tokens: int | None
    output_tokens: int | None
    cost_usd: Decimal | None
    provider: str | None
    model: str | None
    error_code: str | None
    error_message: str | None
    created_at: datetime
    task_name: str | None = None
    current_url: str | None = None
    progress: dict[str, Any] | None = None


class ExecutionDetail(ExecutionOut):
    output: dict[str, Any] | None
    state: dict[str, Any]
    config_snapshot: dict[str, Any]
    browser_session_id: uuid.UUID | None = None


class ExecutionEventOut(CamelModel):
    event: str = Field(validation_alias="type")
    execution_id: uuid.UUID
    seq: int
    timestamp: datetime = Field(validation_alias="created_at")
    data: dict[str, Any]


class ExecutionLogOut(CamelModel):
    id: int
    level: LogLevel
    source: str
    message: str
    data: dict[str, Any] | None
    created_at: datetime


class ArtifactOut(CamelModel):
    id: uuid.UUID
    execution_id: uuid.UUID
    kind: ArtifactKind
    name: str
    content_type: str
    size_bytes: int
    sha256: str
    step: int | None
    meta: dict[str, Any]
    description: str | None
    created_at: datetime


class ControlRequest(CamelModel):
    action: Literal["pause", "resume", "stop", "approve", "reject", "takeover", "release"]
    reason: str | None = Field(None, max_length=500)


class ControlAccepted(CamelModel):
    accepted: bool = True
    action: str
    #: Status at the time of the request. The worker applies the change at its
    #: next safe point and emits an event when it has.
    status: ExecutionStatus
    applied: bool = False


class ExecutionListQuery(CamelModel):
    status: ExecutionStatus | None = None
    agent_id: uuid.UUID | None = None
    task_id: uuid.UUID | None = None
    search: str | None = Field(None, max_length=120)
    created_from: datetime | None = None
    created_to: datetime | None = None
