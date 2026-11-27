from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from app.db.enums import BrowserSessionStatus
from app.schemas.common import CamelModel


class BrowserSessionOut(CamelModel):
    id: uuid.UUID
    execution_id: uuid.UUID
    agent_id: uuid.UUID | None
    status: BrowserSessionStatus
    runtime: str
    browser: str
    headless: bool
    viewport: dict[str, Any]
    current_url: str | None
    page_title: str | None
    takeover_by_id: uuid.UUID | None
    persistent_profile: bool = False
    started_at: datetime | None
    ended_at: datetime | None
    error: str | None
    created_at: datetime
    live_view_available: bool = False


class LiveViewRequest(CamelModel):
    mode: Literal["view", "control"] = "view"


class LiveViewOut(CamelModel):
    #: WebSocket URL for an RFB (noVNC) client. Single use, short-lived.
    url: str
    mode: Literal["view", "control"]
    expires_at: datetime
