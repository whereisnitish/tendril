"""Chat browsers kept open between messages.

After a chat run finishes, its browser isn't destroyed: the session row becomes
`idle` with an `idle_until` deadline, and the container keeps running (Playwright
MCP runs with a shared browser context, so pages and logins survive the run's MCP
connection closing). The next message in the same conversation claims it, so
"go to instagram.com" followed by "open my messages" continues on the same page.

A kept browser closes when:
- `idle_until` passes (CHAT_BROWSER_IDLE_SECONDS after the last run or activity),
- the user leaves or reloads the chat page, or clicks "Close browser" (release),
- the user switches the chat to another agent, or deletes the chat,
- the workspace has more than MAX_IDLE_BROWSERS_PER_WORKSPACE kept (oldest first),
- the container reaches BROWSER_MAX_AGE_SECONDS (orphan reaper).

Between runs the user can watch it (view-only live view) or take control of it
(e.g. to log in), which also keeps it alive.

Container work (attach, destroy) only happens in workers; the API only changes
rows and queues the maintenance job that closes released browsers.
"""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timedelta

from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.browser.manager import remove_container
from app.core.config import get_settings
from app.core.exceptions import ConflictError, NotFoundError, PermissionDeniedError
from app.core.permissions import Action
from app.core.security import now_utc
from app.db.enums import BrowserSessionStatus
from app.db.models import BrowserSession, Conversation
from app.services.context import WorkspaceContext
from app.workers import dispatch

logger = logging.getLogger(__name__)

KEPT_STATUSES = (BrowserSessionStatus.IDLE, BrowserSessionStatus.TAKEOVER)


def idle_window() -> timedelta:
    return timedelta(seconds=get_settings().chat_browser_idle_seconds)


def _kept():  # noqa: ANN202 - SQL condition
    return BrowserSession.idle_until.is_not(None) & BrowserSession.status.in_(KEPT_STATUSES)


def profile_lock_key(agent_id: uuid.UUID | None) -> str:
    return f"profile-lock:{agent_id}"


async def for_conversation(db: AsyncSession, conversation_id: uuid.UUID) -> BrowserSession | None:
    return await db.scalar(
        select(BrowserSession).where(BrowserSession.conversation_id == conversation_id, _kept()).order_by(BrowserSession.created_at.desc()).limit(1)
    )


# ----------------------------------------------------------------- worker side


async def claim(db: AsyncSession, redis: Redis, conversation_id: uuid.UUID, agent_id: uuid.UUID) -> BrowserSession | None:
    """Hand the conversation's kept browser to a new run.

    The kept row is closed and returned (its container keeps running for the caller
    to attach to). A browser kept for another agent, or already past its deadline
    (released), is closed instead and None is returned.
    """
    row = await db.scalar(
        select(BrowserSession).where(BrowserSession.conversation_id == conversation_id, _kept()).with_for_update(skip_locked=True).limit(1)
    )
    if row is None:
        return None
    if row.agent_id != agent_id or (row.idle_until is not None and row.idle_until <= now_utc()):
        await close(db, redis, row, reason="replaced")
        return None
    row.status, row.ended_at, row.idle_until, row.takeover_by_id = BrowserSessionStatus.CLOSED, now_utc(), None, None
    await db.commit()
    return row


async def keep(db: AsyncSession, redis: Redis, session: BrowserSession) -> datetime:
    """Leave a finished chat run's browser open. Returns when it will close if unused."""
    until = now_utc() + idle_window()
    session.status, session.idle_until, session.takeover_by_id, session.ended_at = BrowserSessionStatus.IDLE, until, None, None
    await db.commit()
    if session.profile_volume and session.container_id:
        # The kept browser still holds the agent's persistent profile.
        await redis.set(profile_lock_key(session.agent_id), f"kept:{session.container_id}", ex=int(idle_window().total_seconds()) + 300)
    await enforce_cap(db, redis, session.workspace_id)
    return until


async def close(db: AsyncSession, redis: Redis, session: BrowserSession, *, reason: str) -> None:
    """Close a kept browser: mark the row closed, then destroy the container."""
    container_id = session.container_id
    session.status, session.ended_at, session.idle_until, session.takeover_by_id = BrowserSessionStatus.CLOSED, now_utc(), None, None
    await db.commit()
    if container_id:
        try:
            await remove_container(container_id)
        except Exception:  # noqa: BLE001 - the orphan reaper retries
            logger.warning("Could not remove a kept browser container", exc_info=True)
        lock = await redis.get(profile_lock_key(session.agent_id))
        if lock == f"kept:{container_id}":
            await redis.delete(profile_lock_key(session.agent_id))
    logger.info("Closed kept chat browser %s (%s)", session.id, reason)


async def close_due(db: AsyncSession, redis: Redis) -> int:
    """Close kept browsers whose deadline passed (idle, or released by the user)."""
    rows = (
        await db.scalars(select(BrowserSession).where(_kept(), BrowserSession.idle_until <= now_utc()).with_for_update(skip_locked=True).limit(100))
    ).all()
    for row in rows:
        await close(db, redis, row, reason="idle timeout or released")
    return len(rows)


async def enforce_cap(db: AsyncSession, redis: Redis, workspace_id: uuid.UUID) -> int:
    limit = get_settings().max_idle_browsers_per_workspace
    rows = (
        await db.scalars(
            select(BrowserSession).where(BrowserSession.workspace_id == workspace_id, _kept()).order_by(BrowserSession.idle_until.desc()).offset(limit)
        )
    ).all()
    for row in rows:
        await close(db, redis, row, reason="workspace limit")
    return len(rows)


# ----------------------------------------------------------------- API side (rows only)


async def _owned(db: AsyncSession, ctx: WorkspaceContext, conversation_id: uuid.UUID) -> Conversation:
    conv = await db.scalar(
        select(Conversation).where(Conversation.id == conversation_id, Conversation.workspace_id == ctx.workspace_id, Conversation.user_id == ctx.user_id)
    )
    if conv is None:
        raise NotFoundError("Conversation not found")
    return conv


async def _require_kept(db: AsyncSession, ctx: WorkspaceContext, conversation_id: uuid.UUID) -> BrowserSession:
    await _owned(db, ctx, conversation_id)
    session = await for_conversation(db, conversation_id)
    if session is None or session.idle_until is None or session.idle_until <= now_utc():
        raise ConflictError("This chat's browser has closed", code="browser_closed")
    return session


async def take_control(db: AsyncSession, ctx: WorkspaceContext, conversation_id: uuid.UUID) -> BrowserSession:
    """Let the user drive the kept browser between messages (e.g. to log in)."""
    ctx.require(Action.CONTROL_EXECUTIONS)
    session = await _require_kept(db, ctx, conversation_id)
    if session.status == BrowserSessionStatus.TAKEOVER and session.takeover_by_id != ctx.user_id:
        raise PermissionDeniedError("Someone else is controlling this browser", code="takeover_in_progress")
    session.status, session.takeover_by_id, session.idle_until = BrowserSessionStatus.TAKEOVER, ctx.user_id, now_utc() + idle_window()
    await db.commit()
    return session


async def hand_back(db: AsyncSession, ctx: WorkspaceContext, conversation_id: uuid.UUID) -> BrowserSession:
    session = await _require_kept(db, ctx, conversation_id)
    if session.status == BrowserSessionStatus.TAKEOVER and session.takeover_by_id == ctx.user_id:
        session.status, session.takeover_by_id = BrowserSessionStatus.IDLE, None
    session.idle_until = now_utc() + idle_window()
    await db.commit()
    return session


async def keep_alive(db: AsyncSession, ctx: WorkspaceContext, conversation_id: uuid.UUID) -> BrowserSession:
    """The user is actively using the kept browser (taking control): push the deadline back."""
    session = await _require_kept(db, ctx, conversation_id)
    session.idle_until = now_utc() + idle_window()
    await db.commit()
    return session


async def release(db: AsyncSession, ctx: WorkspaceContext, conversation_id: uuid.UUID) -> bool:
    """The user closed the browser, or left / reloaded the chat page. Returns whether one was open."""
    await _owned(db, ctx, conversation_id)
    session = await for_conversation(db, conversation_id)
    if session is None:
        return False
    session.idle_until = now_utc()
    await db.commit()
    request_cleanup()
    return True


def request_cleanup() -> None:
    try:
        dispatch.enqueue_browser_cleanup()
    except Exception:  # noqa: BLE001 - the periodic job closes it within a minute anyway
        logger.warning("Couldn't queue the kept-browser cleanup job", exc_info=True)
