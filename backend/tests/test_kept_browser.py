"""Chat browsers stay open between messages: reuse, idle timeout, release, takeover, limits."""

from __future__ import annotations

import uuid
from datetime import timedelta

import pytest
from sqlalchemy import select, update

from app.browser.manager import set_runtime_factory
from app.core.config import get_settings
from app.core.redis import create_redis
from app.core.security import now_utc
from app.db.enums import BrowserSessionStatus
from app.db.models import BrowserSession
from app.db.session import get_sessionmaker
from app.orchestration.runner import run_execution
from app.services.browser_sessions import kept
from app.services.executions import service as execution_service
from app.services.llm.client import set_llm_client
from tests.fake_browser import FakeBrowser
from tests.fakes import FakeLLM, reply, tool_call
from tests.helpers import make_agent, make_credential, make_task


@pytest.fixture(autouse=True)
def no_broker(monkeypatch):  # noqa: ANN001, ANN201
    monkeypatch.setattr(execution_service, "enqueue_execution", lambda eid, countdown=None: f"celery-{eid}")


@pytest.fixture
def browser():  # noqa: ANN201
    FakeBrowser.instances.clear()
    FakeBrowser.started_count = 0
    set_runtime_factory(FakeBrowser)
    yield FakeBrowser.instances
    set_runtime_factory(None)


@pytest.fixture
def llm():  # noqa: ANN201
    fake = FakeLLM()
    set_llm_client(fake)
    yield fake
    set_llm_client(None)


def navigate_then_finish(url: str) -> list:
    return [reply(None, tool_call("browser_navigate", url=url)), reply(None, tool_call("finish_task", output="done", summary="done"))]


async def agent_id(s, name: str = "Chat Agent") -> str:  # noqa: ANN001
    cred = await make_credential(s, name=f"Key {uuid.uuid4().hex[:6]}")
    return (await make_agent(s, cred["id"], name=name))["id"]


async def send(s, conv_id: str, content: str, **extra) -> str:  # noqa: ANN001, ANN003
    r = await s.post(f"/api/v1/conversations/{conv_id}/messages", json={"content": content, **extra})
    assert r.status_code == 202, r.text
    return r.json()["execution"]["id"]


async def sessions_of(conv_id: str) -> list[BrowserSession]:
    async with get_sessionmaker()() as db:
        return list(await db.scalars(select(BrowserSession).where(BrowserSession.conversation_id == uuid.UUID(conv_id)).order_by(BrowserSession.created_at)))


async def close_due() -> int:
    redis = create_redis()
    try:
        async with get_sessionmaker()() as db:
            return await kept.close_due(db, redis)
    finally:
        await redis.aclose()


async def new_chat(s) -> tuple[str, str]:  # noqa: ANN001
    aid = await agent_id(s)
    return aid, (await s.post("/api/v1/conversations", json={"agentId": aid})).json()["id"]


async def test_next_message_continues_in_the_same_browser(register, browser, llm) -> None:
    s = await register("Keeps Browser")
    _, conv = await new_chat(s)

    llm.script = navigate_then_finish("https://www.instagram.com/")
    assert await run_execution(uuid.UUID(await send(s, conv, "Navigate to instagram.com"))) == "completed"
    first = browser[0]
    assert first.detached and first.container_id in FakeBrowser.containers  # not destroyed

    detail = (await s.get(f"/api/v1/conversations/{conv}")).json()
    assert detail["browser"]["status"] == "idle" and detail["browser"]["currentUrl"] == "https://www.instagram.com/"
    assert detail["browser"]["liveViewAvailable"] is True

    llm.script = [reply(None, tool_call("finish_task", output="opened", summary="ok"))]
    assert await run_execution(uuid.UUID(await send(s, conv, "Open my messages"))) == "completed"
    second = browser[1]
    assert second.attached and not hasattr(second, "config")  # reattached, no new browser started
    assert second.container_id == first.container_id and FakeBrowser.started_count == 1
    prompt = next(m for m in llm.calls[-1]["messages"] if m["role"] == "user")["content"]
    assert "still open from the previous message" in prompt and "https://www.instagram.com/" in prompt

    rows = await sessions_of(conv)
    assert [r.status for r in rows] == [BrowserSessionStatus.CLOSED, BrowserSessionStatus.IDLE]
    assert rows[0].container_id == rows[1].container_id


async def test_closes_after_idle_timeout(register, browser, llm, browser_cleanups_queued) -> None:
    s = await register("Idle Timeout")
    _, conv = await new_chat(s)
    llm.script = navigate_then_finish("https://example.com")
    await run_execution(uuid.UUID(await send(s, conv, "go")))

    assert await close_due() == 0  # not yet
    async with get_sessionmaker()() as db:
        await db.execute(update(BrowserSession).where(BrowserSession.conversation_id == uuid.UUID(conv)).values(idle_until=now_utc() - timedelta(seconds=1)))
        await db.commit()
    assert await close_due() == 1
    assert browser_cleanups_queued["removed"] == [browser[0].container_id]
    assert (await s.get(f"/api/v1/conversations/{conv}")).json()["browser"] is None

    # The next message starts a fresh browser.
    llm.script = navigate_then_finish("https://example.com")
    await run_execution(uuid.UUID(await send(s, conv, "again")))
    assert FakeBrowser.started_count == 2 and not browser[1].attached


async def test_leaving_the_page_closes_it(register, browser, llm, browser_cleanups_queued) -> None:
    s = await register("Leaves Page")
    _, conv = await new_chat(s)
    llm.script = navigate_then_finish("https://example.com")
    await run_execution(uuid.UUID(await send(s, conv, "go")))

    r = await s.post(f"/api/v1/conversations/{conv}/browser/close")
    assert r.status_code == 202 and browser_cleanups_queued["queued"] == ["cleanup"]
    assert (await s.get(f"/api/v1/conversations/{conv}")).json()["browser"] is None
    assert await close_due() == 1 and browser_cleanups_queued["removed"] == [browser[0].container_id]

    # A message sent before the cleanup job ran doesn't reuse a released browser.
    _, conv2 = await new_chat(s)
    llm.script = navigate_then_finish("https://example.com")
    await run_execution(uuid.UUID(await send(s, conv2, "go")))
    await s.post(f"/api/v1/conversations/{conv2}/browser/close")
    llm.script = navigate_then_finish("https://example.com")
    await run_execution(uuid.UUID(await send(s, conv2, "again")))
    assert not browser[-1].attached


async def test_take_control_between_messages(register, browser, llm) -> None:
    s = await register("Takes Control")
    _, conv = await new_chat(s)
    llm.script = navigate_then_finish("https://www.instagram.com/accounts/login/")
    await run_execution(uuid.UUID(await send(s, conv, "Open the Instagram login page")))
    session_id = (await s.get(f"/api/v1/conversations/{conv}")).json()["browser"]["sessionId"]

    # Watching is allowed while idle; controlling needs a takeover.
    assert (await s.post(f"/api/v1/browser-sessions/{session_id}/live-view", json={"mode": "view"})).status_code == 200
    assert (await s.post(f"/api/v1/browser-sessions/{session_id}/live-view", json={"mode": "control"})).status_code == 403

    taken = await s.post(f"/api/v1/conversations/{conv}/browser/take-control")
    assert taken.status_code == 200 and taken.json()["status"] == "takeover" and taken.json()["controlledByMe"]
    assert (await s.post(f"/api/v1/browser-sessions/{session_id}/live-view", json={"mode": "control"})).status_code == 200
    assert (await s.post(f"/api/v1/conversations/{conv}/browser/keep-alive")).status_code == 200

    # Sending a message while in control hands the browser to the agent.
    llm.script = [reply(None, tool_call("finish_task", output="logged in", summary="ok"))]
    assert await run_execution(uuid.UUID(await send(s, conv, "Now open my messages"))) == "completed"
    assert browser[1].attached

    back = await s.post(f"/api/v1/conversations/{conv}/browser/take-control")
    assert back.status_code == 200
    assert (await s.post(f"/api/v1/conversations/{conv}/browser/hand-back")).json()["status"] == "idle"


async def test_switching_agent_starts_a_new_browser(register, browser, llm, browser_cleanups_queued) -> None:
    s = await register("Switches Agent")
    _, conv = await new_chat(s)
    other = await agent_id(s, "Other Agent")
    llm.script = navigate_then_finish("https://example.com")
    await run_execution(uuid.UUID(await send(s, conv, "go")))
    llm.script = navigate_then_finish("https://example.com")
    await run_execution(uuid.UUID(await send(s, conv, "go on", agentId=other)))
    assert not browser[1].attached and browser_cleanups_queued["removed"] == [browser[0].container_id]


async def test_a_vanished_browser_is_replaced(register, browser, llm) -> None:
    s = await register("Vanished Browser")
    _, conv = await new_chat(s)
    llm.script = navigate_then_finish("https://example.com")
    await run_execution(uuid.UUID(await send(s, conv, "go")))
    FakeBrowser.containers.clear()  # e.g. the container crashed
    llm.script = navigate_then_finish("https://example.com")
    assert await run_execution(uuid.UUID(await send(s, conv, "again"))) == "completed"
    assert FakeBrowser.started_count == 2


async def test_broken_browsers_and_task_runs_are_not_kept(register, browser, llm) -> None:
    s = await register("Not Kept")
    _, conv = await new_chat(s)
    browser_started = len(browser)
    llm.script = [reply(None, tool_call("browser_navigate", url="https://example.com"))]

    eid = await send(s, conv, "go")
    set_runtime_factory(lambda: (b := FakeBrowser(), setattr(b, "disconnect_on", "browser_navigate"))[0])
    assert await run_execution(uuid.UUID(eid)) == "failed"
    set_runtime_factory(FakeBrowser)
    assert (await s.get(f"/api/v1/conversations/{conv}")).json()["browser"] is None
    assert len(browser) == browser_started + 1 and not browser[-1].detached

    # Tasks run outside chat never keep their browser.
    cred = await make_credential(s, name="Task key")
    agent = await make_agent(s, cred["id"], name="Task Agent")
    task = await make_task(s, agent["id"], runImmediately=True)
    llm.script = navigate_then_finish("https://example.com")
    assert await run_execution(uuid.UUID(task["lastExecutionId"])) == "completed"
    assert browser[-1].stopped and not browser[-1].detached
    assert browser[-1].container_id not in FakeBrowser.containers


async def test_workspace_limit_closes_the_oldest(register, browser, llm, monkeypatch, browser_cleanups_queued) -> None:
    monkeypatch.setattr(get_settings(), "max_idle_browsers_per_workspace", 1)
    s = await register("Many Chats")
    _, a = await new_chat(s)
    _, b = await new_chat(s)
    llm.script = navigate_then_finish("https://example.com")
    await run_execution(uuid.UUID(await send(s, a, "go")))
    llm.script = navigate_then_finish("https://example.com")
    await run_execution(uuid.UUID(await send(s, b, "go")))
    assert (await s.get(f"/api/v1/conversations/{a}")).json()["browser"] is None
    assert (await s.get(f"/api/v1/conversations/{b}")).json()["browser"] is not None
    assert browser_cleanups_queued["removed"] == [browser[0].container_id]


async def test_only_the_owner_can_use_the_kept_browser(register, browser, llm) -> None:
    s = await register("Owner Person")
    _, conv = await new_chat(s)
    llm.script = navigate_then_finish("https://example.com")
    await run_execution(uuid.UUID(await send(s, conv, "go")))
    other = await register("Other Person")
    for action in ("take-control", "hand-back", "keep-alive", "close"):
        r = await other.post(f"/api/v1/conversations/{conv}/browser/{action}")
        assert r.status_code == 404, (action, r.text)
