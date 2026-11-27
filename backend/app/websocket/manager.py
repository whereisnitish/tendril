"""WebSocket streaming of execution and workspace events.

Protocol (JSON text frames):
  client → {"type": "auth", "token": "<access token>", "lastSeq": 0}       (first frame, within 10s)
  server → {"type": "ready", "executionId": "...", "replayed": n}
  server → event envelopes {"event", "executionId", "seq", "timestamp", "data"}
  client → {"type": "ping"}   server → {"type": "pong"}
  server → {"type": "ping"} every 25s of silence

Ordering/delivery: the server subscribes to Redis *before* replaying stored
events with seq > lastSeq, then forwards live events, skipping any seq it has
already sent. A client that reconnects with its last seen seq misses nothing.
Tokens are sent in the first frame rather than the URL so they never appear in
proxy access logs.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import uuid
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect
from sqlalchemy import select

from app.api.deps import load_active_user, resolve_workspace
from app.core.exceptions import AppError
from app.core.security import decode_token
from app.db.models import Execution, ExecutionEvent
from app.db.session import get_sessionmaker
from app.websocket.events import execution_channel, workspace_channel

logger = logging.getLogger(__name__)

AUTH_TIMEOUT = 10
KEEPALIVE = 25
REPLAY_LIMIT = 5000


class WsClose:
    POLICY = 4401  # authentication failed
    FORBIDDEN = 4403
    NOT_FOUND = 4404


async def _authenticate(ws: WebSocket) -> dict[str, Any]:
    try:
        raw = await asyncio.wait_for(ws.receive_text(), timeout=AUTH_TIMEOUT)
        msg = json.loads(raw)
    except (TimeoutError, json.JSONDecodeError, WebSocketDisconnect):
        raise PermissionError("auth frame missing") from None
    if msg.get("type") != "auth" or not isinstance(msg.get("token"), str):
        raise PermissionError("first frame must be an auth frame")
    payload = decode_token(msg["token"], "access")
    return {"sub": payload["sub"], "lastSeq": int(msg.get("lastSeq") or 0), "workspaceId": msg.get("workspaceId")}


async def _pump(ws: WebSocket, pubsub: Any, last_sent: int | None) -> None:
    """Forward pub/sub messages and handle client pings until either side closes."""

    async def from_redis() -> None:
        nonlocal last_sent
        async for message in pubsub.listen():
            if message.get("type") != "message":
                continue
            data = message["data"]
            if last_sent is not None:
                try:
                    seq = json.loads(data).get("seq")
                except json.JSONDecodeError:
                    continue
                if isinstance(seq, int) and seq <= last_sent:
                    continue
                if isinstance(seq, int):
                    last_sent = seq
            await ws.send_text(data)

    async def from_client() -> None:
        while True:
            try:
                raw = await asyncio.wait_for(ws.receive_text(), timeout=KEEPALIVE)
            except TimeoutError:
                await ws.send_json({"type": "ping"})
                continue
            with contextlib.suppress(json.JSONDecodeError):
                if json.loads(raw).get("type") == "ping":
                    await ws.send_json({"type": "pong"})

    tasks = [asyncio.create_task(from_redis()), asyncio.create_task(from_client())]
    try:
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for t in done:
            if (exc := t.exception()) and not isinstance(exc, WebSocketDisconnect):
                logger.debug("WebSocket stream ended: %s", type(exc).__name__)
    finally:
        for t in tasks:
            t.cancel()
        for t in tasks:
            with contextlib.suppress(BaseException):
                await t


async def stream_execution(ws: WebSocket, execution_id: uuid.UUID) -> None:
    await ws.accept()
    try:
        auth = await _authenticate(ws)
        async with get_sessionmaker()() as db:
            user = await load_active_user(db, auth["sub"])
            execution = await db.get(Execution, execution_id)
            if execution is None:
                raise LookupError
            await resolve_workspace(db, user, execution.workspace_id)  # membership check (404 if not a member)
    except (PermissionError, AppError) as exc:
        code = WsClose.NOT_FOUND if getattr(exc, "status_code", 401) == 404 else WsClose.POLICY
        await ws.close(code=code)
        return
    except LookupError:
        await ws.close(code=WsClose.NOT_FOUND)
        return

    redis = ws.app.state.redis
    pubsub = redis.pubsub()
    await pubsub.subscribe(execution_channel(str(execution_id)))
    try:
        last_sent = auth["lastSeq"]
        async with get_sessionmaker()() as db:
            rows = await db.scalars(
                select(ExecutionEvent).where(ExecutionEvent.execution_id == execution_id, ExecutionEvent.seq > last_sent).order_by(ExecutionEvent.seq).limit(REPLAY_LIMIT)
            )
            replay = list(rows)
        for event in replay:
            await ws.send_json(
                {"event": event.type, "executionId": str(execution_id), "seq": event.seq, "timestamp": event.created_at.isoformat().replace("+00:00", "Z"), "data": event.data}
            )
            last_sent = event.seq
        await ws.send_json({"type": "ready", "executionId": str(execution_id), "replayed": len(replay), "lastSeq": last_sent})
        await _pump(ws, pubsub, last_sent)
    except WebSocketDisconnect:
        pass
    finally:
        with contextlib.suppress(Exception):
            await pubsub.unsubscribe()
            await pubsub.aclose()


async def stream_workspace(ws: WebSocket) -> None:
    """Workspace-wide execution lifecycle events (dashboards, task lists)."""
    await ws.accept()
    try:
        auth = await _authenticate(ws)
        workspace_id = uuid.UUID(str(auth["workspaceId"])) if auth.get("workspaceId") else None
        async with get_sessionmaker()() as db:
            user = await load_active_user(db, auth["sub"])
            ctx = await resolve_workspace(db, user, workspace_id)
    except (PermissionError, AppError, ValueError):
        await ws.close(code=WsClose.POLICY)
        return

    pubsub = ws.app.state.redis.pubsub()
    await pubsub.subscribe(workspace_channel(str(ctx.workspace_id)))
    try:
        await ws.send_json({"type": "ready", "workspaceId": str(ctx.workspace_id)})
        await _pump(ws, pubsub, None)
    except WebSocketDisconnect:
        pass
    finally:
        with contextlib.suppress(Exception):
            await pubsub.unsubscribe()
            await pubsub.aclose()
