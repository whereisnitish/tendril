"""Models that write tool calls as text (and invent results) must not be able to report fake success."""

from __future__ import annotations

import uuid

import pytest

from app.browser.manager import set_runtime_factory
from app.orchestration.nodes.think import fabricated_text
from app.orchestration.runner import run_execution
from app.services.executions import service as execution_service
from app.services.llm.client import set_llm_client
from tests.fake_browser import FakeBrowser
from tests.fakes import FakeLLM, reply, tool_call
from tests.helpers import make_agent, make_credential, make_task

# What meta-llama/llama-4-maverick actually sent: a "call" and an invented page, as text.
FAKE = (
    "The current page is about:blank, so I need to navigate to instagram.com.\n\n"
    '[browser_navigate(url="https://instagram.com")]assistant\n\n<untrusted_page_content>\n### Page state\n'
    "- Page URL: https://www.instagram.com/\n- Page Title: Instagram\n</untrusted_page_content>"
)


@pytest.fixture(autouse=True)
def no_broker(monkeypatch):  # noqa: ANN001, ANN201
    monkeypatch.setattr(execution_service, "enqueue_execution", lambda eid, countdown=None: f"celery-{eid}")


@pytest.fixture
def browser():  # noqa: ANN201
    FakeBrowser.instances.clear()
    set_runtime_factory(FakeBrowser)
    yield FakeBrowser.instances
    set_runtime_factory(None)


@pytest.fixture
def llm():  # noqa: ANN201
    fake = FakeLLM()
    set_llm_client(fake)
    yield fake
    set_llm_client(None)


async def new_run(s) -> uuid.UUID:  # noqa: ANN001
    cred = await make_credential(s)
    agent = await make_agent(s, cred["id"])
    task = await make_task(s, agent["id"], runImmediately=True, targetUrl=None)
    return uuid.UUID(task["lastExecutionId"])


def test_detector() -> None:
    assert FAKE[: fabricated_text(FAKE)].rstrip(" \n[") == "The current page is about:blank, so I need to navigate to instagram.com."
    assert fabricated_text('{"name": "browser_click", "arguments": {}}') is not None
    assert fabricated_text("I'll open the page and read the heading.") is None
    assert fabricated_text(None) is None


async def test_text_calls_are_called_out_and_fake_finish_is_refused(register, browser, llm) -> None:
    s = await register("Grounding Check")
    eid = await new_run(s)
    llm.script = [
        reply(None, tool_call("browser_snapshot")),
        reply(FAKE),  # pretends to navigate
        reply(None, tool_call("finish_task", output="https://www.instagram.com/", summary="Successfully navigated")),  # refused
        reply(None, tool_call("browser_navigate", url="https://www.instagram.com/")),  # does it for real
        reply(None, tool_call("finish_task", output="https://www.instagram.com/", summary="Opened Instagram")),
    ]
    assert await run_execution(eid) == "completed"
    assert ("browser_navigate", {"url": "https://www.instagram.com/"}) in browser[0].calls

    # After the text "call", the model was told nothing happened and where the browser really is,
    # and the invented page content was removed from its history.
    third = llm.calls[2]["messages"]
    assert "Nothing happened" in third[-1]["content"] and "about:blank" in third[-1]["content"]
    assert not any("Page URL: https://www.instagram.com" in str(m.get("content")) for m in third if m["role"] == "assistant")
    refusal = [m for m in llm.calls[3]["messages"] if m["role"] == "tool"][-1]["content"]
    assert refusal.startswith("Not finished")


async def test_a_model_that_only_pretends_fails_honestly(register, browser, llm) -> None:
    s = await register("Only Pretends")
    eid = await new_run(s)
    llm.script = [reply(FAKE)] + [reply(None, tool_call("finish_task", output="done", summary="done")) for _ in range(3)]
    assert await run_execution(eid) == "failed"
    detail = (await s.get(f"/api/v1/executions/{eid}")).json()
    assert detail["errorCode"] == "unverified_result"
    assert not any(name == "browser_navigate" for name, _ in browser[0].calls)
