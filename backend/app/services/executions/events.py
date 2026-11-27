"""Persist execution events and logs, then publish them on Redis.

Persist-then-publish: a client that reconnects replays from the database
(`seq > lastSeq`), so a dropped pub/sub message is never lost.
"""

from __future__ import annotations

import json
import logging
import uuid
from typing import Any

from redis.asyncio import Redis
from redis.exceptions import RedisError
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import redact
from app.core.security import now_utc
from app.db.enums import LogLevel
from app.db.models import Execution, ExecutionEvent, ExecutionLog
from app.websocket.events import WORKSPACE_EVENTS, envelope, execution_channel, workspace_channel

logger = logging.getLogger(__name__)

MAX_EVENT_DATA_CHARS = 20_000


def _bounded(data: dict[str, Any]) -> dict[str, Any]:
    text = json.dumps(data, default=str)
    if len(text) <= MAX_EVENT_DATA_CHARS:
        return json.loads(text)
    return {"truncated": True, "preview": text[:MAX_EVENT_DATA_CHARS]}


async def emit_event(
    db: AsyncSession,
    redis: Redis | None,
    execution_id: uuid.UUID,
    workspace_id: uuid.UUID,
    event: str,
    data: dict[str, Any] | None = None,
    *,
    commit: bool = True,
) -> dict[str, Any]:
    payload = _bounded(data or {})
    seq = (
        await db.execute(update(Execution).where(Execution.id == execution_id).values(event_seq=Execution.event_seq + 1).returning(Execution.event_seq))
    ).scalar_one()
    created = now_utc()
    db.add(ExecutionEvent(execution_id=execution_id, workspace_id=workspace_id, seq=seq, type=event, data=payload, created_at=created))
    if commit:
        await db.commit()
    message = envelope(event, str(execution_id), seq, created, payload)
    if redis is not None:
        try:
            body = json.dumps(message, default=str)
            await redis.publish(execution_channel(str(execution_id)), body)
            if event in WORKSPACE_EVENTS:
                await redis.publish(workspace_channel(str(workspace_id)), body)
        except RedisError:
            logger.warning("Could not publish event %s (persisted; clients will replay)", event, extra={"execution_id": execution_id})
    return message


async def add_log(
    db: AsyncSession,
    execution_id: uuid.UUID,
    workspace_id: uuid.UUID,
    message: str,
    *,
    level: LogLevel = LogLevel.INFO,
    source: str = "system",
    data: dict[str, Any] | None = None,
) -> None:
    db.add(
        ExecutionLog(
            execution_id=execution_id,
            workspace_id=workspace_id,
            level=level,
            source=source,
            message=redact(message)[:10_000],
            data=_bounded(data) if data else None,
        )
    )
