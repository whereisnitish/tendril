from __future__ import annotations

import uuid

from fastapi import APIRouter, WebSocket

from app.websocket.manager import stream_execution, stream_workspace

router = APIRouter(prefix="/ws", tags=["websocket"])


@router.websocket("/executions/{execution_id}")
async def execution_events(websocket: WebSocket, execution_id: uuid.UUID) -> None:
    """Live events of one execution. See `app/websocket/manager.py` for the protocol."""
    await stream_execution(websocket, execution_id)


@router.websocket("/workspace")
async def workspace_events(websocket: WebSocket) -> None:
    """Lifecycle events of every execution in a workspace."""
    await stream_workspace(websocket)
