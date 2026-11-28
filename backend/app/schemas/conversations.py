from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from pydantic import Field

from app.db.enums import ExecutionStatus
from app.schemas.common import CamelModel


class ConversationCreate(CamelModel):
    agent_id: uuid.UUID | None = None
    title: str | None = Field(None, min_length=1, max_length=200)


class ConversationUpdate(CamelModel):
    agent_id: uuid.UUID | None = None
    title: str | None = Field(None, min_length=1, max_length=200)


class ConversationOut(CamelModel):
    id: uuid.UUID
    title: str
    agent_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime
    last_message_at: datetime
    #: Status of the latest turn's execution (for list indicators).
    last_status: ExecutionStatus | None = None


class MessageCreate(CamelModel):
    content: str = Field(min_length=1, max_length=8000)
    #: Send this turn to another agent (also becomes the conversation's agent).
    agent_id: uuid.UUID | None = None


class TurnExecution(CamelModel):
    """The agent's side of a turn. Live progress comes from the execution WebSocket."""

    id: uuid.UUID
    status: ExecutionStatus
    started_at: datetime | None
    completed_at: datetime | None
    duration_ms: int | None
    total_steps: int
    error_code: str | None
    error_message: str | None
    output: dict[str, Any] | None
    browser_session_id: uuid.UUID | None
    #: What the agent is waiting for (approval / help), when status is waiting_for_approval.
    awaiting: dict[str, Any] | None = None


class TurnOut(CamelModel):
    id: uuid.UUID
    content: str
    agent_id: uuid.UUID | None
    agent_name: str | None
    task_id: uuid.UUID | None
    created_at: datetime
    execution: TurnExecution | None


class KeptBrowserOut(CamelModel):
    """The chat's browser, kept open between messages so the next one continues on it."""

    session_id: uuid.UUID
    #: `idle` (watch-only) or `takeover` (someone is controlling it).
    status: str
    #: Closes at this time unless the chat is used again.
    idle_until: datetime
    current_url: str | None
    page_title: str | None
    #: The current user is the one controlling it.
    controlled_by_me: bool
    live_view_available: bool


class ConversationDetail(ConversationOut):
    turns: list[TurnOut]
    #: Present while the chat's browser is kept open between messages.
    browser: KeptBrowserOut | None = None
