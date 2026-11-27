"""Workspace-channel events for workflow runs.

Workflow progress is published on the workspace stream only; the per-node
executions keep their own persisted event streams (replayable over WebSocket).
"""

from __future__ import annotations

import json
import logging
import uuid
from typing import Any

from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.core.security import now_utc
from app.websocket.events import workspace_channel

logger = logging.getLogger(__name__)


async def publish_workflow_event(redis: Redis | None, workspace_id: uuid.UUID, run_id: uuid.UUID, event: str, data: dict[str, Any] | None = None) -> dict[str, Any]:
    message = {
        "event": event,
        "workflowExecutionId": str(run_id),
        "timestamp": now_utc().isoformat().replace("+00:00", "Z"),
        "data": data or {},
    }
    if redis is not None:
        try:
            await redis.publish(workspace_channel(str(workspace_id)), json.dumps(message, default=str))
        except RedisError:
            logger.warning("Could not publish workflow event %s", event)
    return message
