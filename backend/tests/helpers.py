"""Shared builders for API tests."""

from __future__ import annotations

from typing import Any


async def make_credential(s, provider: str = "openai", name: str = "Prod key", api_key: str = "sk-proj-abcdefghijklmnopqrstuvwxyz1234", **extra: Any) -> dict:  # noqa: ANN001
    r = await s.post("/api/v1/api-keys", json={"provider": provider, "name": name, "apiKey": api_key, **extra})
    assert r.status_code == 201, r.text
    return r.json()


async def make_agent(s, credential_id: str | None = None, **overrides: Any) -> dict:  # noqa: ANN001
    body: dict[str, Any] = {
        "name": "Lead Research Agent",
        "description": "Finds companies",
        "systemPrompt": "Be careful.",
        "llm": {"provider": "openai", "model": "gpt-4.1", "credentialId": credential_id, "temperature": 0.1, "maxSteps": 10},
        **overrides,
    }
    r = await s.post("/api/v1/agents", json=body)
    assert r.status_code == 201, r.text
    return r.json()


async def make_task(s, agent_id: str, **overrides: Any) -> dict:  # noqa: ANN001
    body = {"name": "Collect products", "instructions": "Open the site and list products.", "targetUrl": "https://example.com", "agentId": agent_id, **overrides}
    r = await s.post("/api/v1/tasks", json=body, headers=overrides.pop("headers", {}) if "headers" in overrides else {})
    assert r.status_code in (200, 201), r.text
    return r.json()

