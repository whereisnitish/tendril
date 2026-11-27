"""Optional end-to-end run with a REAL LLM provider and a REAL browser.

Never runs by default. Inside the worker container, with your own key:

    docker compose run --rm -v "$PWD/../backend/tests:/app/tests" \
      -e RUN_BROWSER_TESTS=1 -e LIVE_LLM_PROVIDER=openai -e LIVE_LLM_MODEL=gpt-4.1-mini -e LIVE_LLM_API_KEY=sk-... \
      -e TEST_DATABASE_URL=postgresql+asyncpg://USER:PASS@postgres:5432/agentline_test -e TEST_REDIS_URL=redis://redis:6379/15 \
      worker pytest -m live_llm -s

The key is used for one short task (a few thousand tokens) and is never logged.
"""

from __future__ import annotations

import os
import uuid

import pytest

from app.browser.manager import set_runtime_factory
from app.orchestration.runner import run_execution
from app.services.executions import service as execution_service
from app.services.llm.client import LiteLLMClient, set_llm_client

pytestmark = [
    pytest.mark.live_llm,
    pytest.mark.skipif(
        not (os.environ.get("LIVE_LLM_API_KEY") or os.environ.get("LIVE_LLM_PROVIDER") == "ollama") or os.environ.get("RUN_BROWSER_TESTS") != "1",
        reason="set LIVE_LLM_PROVIDER, LIVE_LLM_MODEL, LIVE_LLM_API_KEY and RUN_BROWSER_TESTS=1",
    ),
]


async def test_real_agent_reads_a_page(register, monkeypatch) -> None:
    monkeypatch.setattr(execution_service, "enqueue_execution", lambda eid, countdown=None: "in-process")
    set_llm_client(LiteLLMClient())
    set_runtime_factory(None)
    provider, model = os.environ["LIVE_LLM_PROVIDER"], os.environ["LIVE_LLM_MODEL"]
    s = await register("Live Tester")
    cred_body = {"provider": provider, "name": "live", "apiKey": os.environ.get("LIVE_LLM_API_KEY"), "baseUrl": os.environ.get("LIVE_LLM_BASE_URL")}
    cred = (await s.post("/api/v1/api-keys", json={k: v for k, v in cred_body.items() if v})).json()
    agent = (await s.post("/api/v1/agents", json={"name": "Live agent", "llm": {"provider": provider, "model": model, "credentialId": cred["id"], "maxSteps": 8}})).json()
    schema = {"type": "object", "properties": {"heading": {"type": "string"}}, "required": ["heading"]}
    task = (
        await s.post(
            "/api/v1/tasks",
            json={
                "name": "Read heading",
                "instructions": "Open the start URL and return the main page heading.",
                "targetUrl": "https://example.com",
                "agentId": agent["id"],
                "outputFormat": "structured",
                "outputSchema": schema,
                "runImmediately": True,
            },
        )
    ).json()
    outcome = await run_execution(uuid.UUID(task["lastExecutionId"]))
    detail = (await s.get(f"/api/v1/executions/{task['lastExecutionId']}")).json()
    assert outcome == "completed", detail.get("errorMessage")
    assert "example domain" in detail["output"]["data"]["heading"].lower()
    assert detail["inputTokens"] and detail["outputTokens"]
