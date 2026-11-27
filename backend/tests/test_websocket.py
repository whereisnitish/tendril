"""WebSocket delivery tests against a real uvicorn server in the test loop."""

from __future__ import annotations

import asyncio
import json
import socket
import uuid

import pytest
import pytest_asyncio
import uvicorn
import websockets
from websockets.exceptions import ConnectionClosed

from app.core.redis import create_redis
from app.db.session import get_sessionmaker
from app.main import create_app
from app.services.executions import service as execution_service
from app.services.executions.events import emit_event
from tests.helpers import make_agent, make_credential, make_task


@pytest.fixture(autouse=True)
def no_broker(monkeypatch):
    monkeypatch.setattr(execution_service, "enqueue_execution", lambda eid, countdown=None: f"celery-{eid}")


@pytest_asyncio.fixture
async def server():
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    srv = uvicorn.Server(uvicorn.Config(create_app(), host="127.0.0.1", port=port, log_level="warning", lifespan="on"))
    task = asyncio.create_task(srv.serve())
    for _ in range(100):
        if srv.started:
            break
        await asyncio.sleep(0.05)
    yield f"ws://127.0.0.1:{port}/api/v1/ws"
    srv.should_exit = True
    await task


async def _emit(execution_id: str, workspace_id: str, event: str, data: dict) -> None:
    redis = create_redis()
    async with get_sessionmaker()() as db:
        await emit_event(db, redis, uuid.UUID(execution_id), uuid.UUID(workspace_id), event, data)
    await redis.aclose()


async def _recv(ws, timeout: float = 5) -> dict:  # noqa: ANN001
    return json.loads(await asyncio.wait_for(ws.recv(), timeout))


async def _execution(s) -> str:  # noqa: ANN001
    cred = await make_credential(s)
    agent = await make_agent(s, cred["id"])
    return (await make_task(s, agent["id"], runImmediately=True))["lastExecutionId"]


async def test_requires_auth_frame(server, register) -> None:
    s = await register("Ws Owner")
    eid = await _execution(s)
    async with websockets.connect(f"{server}/executions/{eid}") as ws:
        await ws.send(json.dumps({"type": "auth", "token": "garbage"}))
        with pytest.raises(ConnectionClosed) as exc:
            await _recv(ws)
        assert exc.value.rcvd.code == 4401


async def test_other_workspace_is_rejected(server, register) -> None:
    alice = await register("Alice Owner")
    bob = await register("Bob Owner")
    eid = await _execution(alice)
    async with websockets.connect(f"{server}/executions/{eid}") as ws:
        await ws.send(json.dumps({"type": "auth", "token": bob.access}))
        with pytest.raises(ConnectionClosed) as exc:
            await _recv(ws)
        assert exc.value.rcvd.code == 4404


async def test_replay_live_and_reconnect_without_gaps(server, register) -> None:
    s = await register("Live Owner")
    eid = await _execution(s)  # seq 1: execution.queued
    await _emit(eid, s.workspace_id, "execution.started", {})  # seq 2

    async with websockets.connect(f"{server}/executions/{eid}") as ws:
        await ws.send(json.dumps({"type": "auth", "token": s.access, "lastSeq": 0}))
        replay = [await _recv(ws), await _recv(ws)]
        assert [e["seq"] for e in replay] == [1, 2] and replay[1]["event"] == "execution.started"
        ready = await _recv(ws)
        assert ready["type"] == "ready" and ready["replayed"] == 2

        await _emit(eid, s.workspace_id, "agent.action_started", {"action": "browser_navigate", "url": "https://example.com"})
        live = await _recv(ws)
        assert live["seq"] == 3 and live["event"] == "agent.action_started"
        assert set(live) == {"event", "executionId", "seq", "timestamp", "data"}
        assert live["timestamp"].endswith("Z") and live["data"]["url"] == "https://example.com"

        await ws.send(json.dumps({"type": "ping"}))
        assert (await _recv(ws))["type"] == "pong"

    # Events emitted while disconnected are replayed after reconnecting.
    await _emit(eid, s.workspace_id, "tool.called", {"tool": "browser_click"})
    await _emit(eid, s.workspace_id, "tool.result", {"ok": True})
    async with websockets.connect(f"{server}/executions/{eid}") as ws:
        await ws.send(json.dumps({"type": "auth", "token": s.access, "lastSeq": 3}))
        missed = [await _recv(ws), await _recv(ws)]
        assert [e["seq"] for e in missed] == [4, 5]
        assert (await _recv(ws))["type"] == "ready"


async def test_workspace_stream_gets_lifecycle_events_only(server, register) -> None:
    s = await register("Dash Owner")
    eid = await _execution(s)
    async with websockets.connect(f"{server}/workspace") as ws:
        await ws.send(json.dumps({"type": "auth", "token": s.access, "workspaceId": s.workspace_id}))
        assert (await _recv(ws))["type"] == "ready"
        await _emit(eid, s.workspace_id, "tool.called", {"tool": "x"})  # not a workspace event
        await _emit(eid, s.workspace_id, "execution.completed", {"summary": "done"})
        msg = await _recv(ws)
        assert msg["event"] == "execution.completed" and msg["executionId"] == eid
