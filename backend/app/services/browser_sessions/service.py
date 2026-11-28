"""Browser session queries and noVNC live-view access.

Live view flow:
1. `POST /browser-sessions/{id}/live-view` (authenticated, workspace-checked)
   returns `wss://<host>/live/<session>/<mode>/websockify?token=<jwt>`.
2. The browser opens that WebSocket. The live-proxy calls
   `/internal/live-auth` (`auth_request`), which validates the token, marks it
   used (single use), checks the session is still live and, for `control`,
   that the caller holds the takeover. It answers with the container's
   internal `host:port`, and only then is the WebSocket proxied.
"""

from __future__ import annotations

import re
import uuid
from datetime import timedelta
from typing import Literal

from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import AuthenticationError, ConflictError, NotFoundError, PermissionDeniedError
from app.core.permissions import Action
from app.core.security import create_scoped_token, decode_token, now_utc
from app.db.enums import BrowserSessionStatus
from app.db.models import BrowserSession
from app.schemas.browser import BrowserSessionOut, LiveViewOut
from app.schemas.common import Page, PageParams
from app.services.context import WorkspaceContext

# `idle`: a chat's browser kept open between messages (watchable, and controllable after a takeover).
LIVE_STATUSES = (BrowserSessionStatus.READY, BrowserSessionStatus.PAUSED, BrowserSessionStatus.TAKEOVER, BrowserSessionStatus.IDLE)
_LIVE_PATH = re.compile(r"^/live/(?P<sid>[0-9a-f-]{36})/(?P<mode>view|control)/websockify\?(?:.*&)?token=(?P<token>[A-Za-z0-9._\-]+)")


def to_out(s: BrowserSession) -> BrowserSessionOut:
    out = BrowserSessionOut.model_validate(s)
    out.persistent_profile = s.profile_volume is not None
    out.live_view_available = s.status in LIVE_STATUSES and not s.headless
    return out


async def get_session(db: AsyncSession, ctx: WorkspaceContext, session_id: uuid.UUID) -> BrowserSession:
    s = await db.scalar(select(BrowserSession).where(BrowserSession.id == session_id, BrowserSession.workspace_id == ctx.workspace_id))
    if s is None:
        raise NotFoundError("Browser session not found")
    return s


async def list_sessions(db: AsyncSession, ctx: WorkspaceContext, status: BrowserSessionStatus | None, live_only: bool, page: PageParams) -> Page[BrowserSessionOut]:
    stmt = select(BrowserSession).where(BrowserSession.workspace_id == ctx.workspace_id)
    if status:
        stmt = stmt.where(BrowserSession.status == status)
    if live_only:
        stmt = stmt.where(BrowserSession.status.in_(LIVE_STATUSES))
    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = await db.scalars(stmt.order_by(BrowserSession.created_at.desc()).offset(page.offset).limit(page.page_size))
    return Page(items=[to_out(s) for s in rows], total=total, page=page.page, page_size=page.page_size)


async def issue_live_view(db: AsyncSession, ctx: WorkspaceContext, session_id: uuid.UUID, mode: Literal["view", "control"]) -> LiveViewOut:
    ctx.require(Action.VIEW if mode == "view" else Action.CONTROL_EXECUTIONS)
    s = await get_session(db, ctx, session_id)
    if s.status not in LIVE_STATUSES:
        raise ConflictError("This browser session is not live", code="session_not_live")
    if s.headless:
        raise ConflictError("Live view isn't available for headless sessions", code="headless_session")
    if mode == "control" and not (s.status == BrowserSessionStatus.TAKEOVER and s.takeover_by_id == ctx.user_id):
        raise PermissionDeniedError("Request a human takeover before controlling the browser", code="takeover_required")
    settings = get_settings()
    token = create_scoped_token(
        str(ctx.user_id), "live", settings.live_view_token_ttl_seconds, {"sid": str(s.id), "ws": str(ctx.workspace_id), "mode": mode}
    )
    base = settings.live_view_public_base.rstrip("/")
    return LiveViewOut(
        url=f"{base}/{s.id}/{mode}/websockify?token={token}",
        mode=mode,
        expires_at=now_utc() + timedelta(seconds=settings.live_view_token_ttl_seconds),
    )


async def authorize_live_connection(db: AsyncSession, redis: Redis, original_uri: str) -> str:
    """Validate a live-view WebSocket handshake. Returns the internal upstream `host:port`."""
    match = _LIVE_PATH.match(original_uri or "")
    if not match:
        raise AuthenticationError("Malformed live-view request")
    payload = decode_token(match["token"], "live")
    if payload.get("sid") != match["sid"] or payload.get("mode") != match["mode"]:
        raise AuthenticationError("Token does not match this session")
    # Single use: a leaked URL can't be replayed.
    if not await redis.set(f"live:jti:{payload['jti']}", "1", nx=True, ex=get_settings().live_view_token_ttl_seconds + 60):
        raise AuthenticationError("Live-view token already used", code="token_reused")
    s = await db.scalar(select(BrowserSession).where(BrowserSession.id == uuid.UUID(match["sid"]), BrowserSession.workspace_id == uuid.UUID(payload["ws"])))
    if s is None or s.status not in LIVE_STATUSES:
        raise AuthenticationError("Session is not live")
    if match["mode"] == "control":
        if not (s.status == BrowserSessionStatus.TAKEOVER and str(s.takeover_by_id) == payload["sub"]):
            raise AuthenticationError("Takeover is no longer active")
        upstream = s.novnc_control_url
    else:
        upstream = s.novnc_view_url
    if not upstream:
        raise AuthenticationError("Session has no live view")
    return upstream
