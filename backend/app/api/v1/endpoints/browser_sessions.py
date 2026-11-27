from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.api.deps import DB, Ctx
from app.db.enums import BrowserSessionStatus
from app.schemas.browser import BrowserSessionOut, LiveViewOut, LiveViewRequest
from app.schemas.common import Page, PageParams
from app.services.browser_sessions import service

router = APIRouter(prefix="/browser-sessions", tags=["browser_sessions"])


@router.get("", response_model=Page[BrowserSessionOut])
async def list_sessions(
    ctx: Ctx, db: DB, page: Annotated[PageParams, Depends()], status: BrowserSessionStatus | None = None, live: bool = Query(False)
) -> Page[BrowserSessionOut]:
    return await service.list_sessions(db, ctx, status, live, page)


@router.get("/{session_id}", response_model=BrowserSessionOut)
async def get_session(session_id: uuid.UUID, ctx: Ctx, db: DB) -> BrowserSessionOut:
    return service.to_out(await service.get_session(db, ctx, session_id))


@router.post("/{session_id}/live-view", response_model=LiveViewOut)
async def live_view(session_id: uuid.UUID, body: LiveViewRequest, ctx: Ctx, db: DB) -> LiveViewOut:
    """Short-lived, single-use noVNC WebSocket URL. `control` requires an active takeover by you."""
    return await service.issue_live_view(db, ctx, session_id, body.mode)
