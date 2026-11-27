from __future__ import annotations

import pytest

from app.services.executions import service as execution_service
from tests.helpers import make_agent, make_credential, make_task


async def allow_js(workspace_id: str) -> None:
    import uuid

    from app.db.models import Workspace
    from app.db.session import get_sessionmaker

    async with get_sessionmaker()() as db:
        ws = await db.get(Workspace, uuid.UUID(workspace_id))
        ws.settings = {**(ws.settings or {}), "security": {"allow_js_execution": True}}
        await db.commit()


@pytest.fixture(autouse=True)
def enqueued(monkeypatch):
    """Capture enqueued executions instead of talking to a broker."""
    calls: list[str] = []
    monkeypatch.setattr(execution_service, "enqueue_execution", lambda eid, countdown=None: calls.append(str(eid)) or f"celery-{eid}")
    return calls


async def test_agent_crud_defaults_and_permissions(register) -> None:
    s = await register("Ann Owner")
    cred = await make_credential(s)
    agent = await make_agent(s, cred["id"])
    assert agent["status"] == "idle"
    assert agent["toolPermissions"]["execute_js"] is False and agent["toolPermissions"]["download"] is False
    assert agent["toolPermissions"]["navigate"] is True
    assert agent["browser"]["browser"] == "chromium" and agent["browser"]["headless"] is False

    # JavaScript execution is disabled by workspace policy unless an admin allows it.
    r = await s.patch(f"/api/v1/agents/{agent['id']}", json={"toolPermissions": {"execute_js": True}})
    assert r.status_code == 422 and r.json()["error"]["code"] == "js_execution_disabled"
    await allow_js(s.workspace_id)
    r = await s.patch(f"/api/v1/agents/{agent['id']}", json={"toolPermissions": {"execute_js": True}, "name": "Renamed"})
    assert r.status_code == 200 and r.json()["toolPermissions"]["execute_js"] is True and r.json()["name"] == "Renamed"
    assert r.json()["toolPermissions"]["navigate"] is True  # untouched permissions stay


async def test_agent_validation(register) -> None:
    s = await register("Val Owner")
    other = await register("Other Owner")
    foreign = await make_credential(other)
    r = await s.post("/api/v1/agents", json={"name": "x", "llm": {"provider": "openai", "model": "gpt-4.1", "credentialId": foreign["id"]}})
    assert r.status_code == 422 and r.json()["error"]["code"] == "credential_not_found"
    r = await s.post("/api/v1/agents", json={"name": "x", "llm": {"provider": "nope", "model": "m"}})
    assert r.status_code == 422
    r = await s.post("/api/v1/agents", json={"name": "x", "llm": {"provider": "openai", "model": "gpt-4.1"}, "browser": {"browser": "firefox"}})
    assert r.status_code == 422


async def test_agent_list_filter_search_sort_paginate(register) -> None:
    s = await register("List Owner")
    for i, name in enumerate(["Alpha scraper", "Beta monitor", "Gamma scraper"]):
        await make_agent(s, name=name, llm={"provider": "openai" if i else "anthropic", "model": "m"})
    page = (await s.get("/api/v1/agents", params={"search": "scraper", "sort": "name"})).json()
    assert page["total"] == 2 and [a["name"] for a in page["items"]] == ["Alpha scraper", "Gamma scraper"]
    assert (await s.get("/api/v1/agents", params={"provider": "anthropic"})).json()["total"] == 1
    page = (await s.get("/api/v1/agents", params={"pageSize": 2, "page": 2})).json()
    assert page["total"] == 3 and len(page["items"]) == 1


async def test_duplicate_pause_resume_archive(register) -> None:
    s = await register("Dup Owner")
    agent = await make_agent(s)
    copy = (await s.post(f"/api/v1/agents/{agent['id']}/duplicate")).json()
    assert copy["name"].endswith("(copy)") and copy["id"] != agent["id"]
    assert (await s.post(f"/api/v1/agents/{agent['id']}/pause")).json()["status"] == "paused"
    assert (await s.post(f"/api/v1/agents/{agent['id']}/pause")).status_code == 409
    assert (await s.post(f"/api/v1/agents/{agent['id']}/resume")).json()["status"] == "idle"
    assert (await s.delete(f"/api/v1/agents/{agent['id']}")).status_code == 204
    assert (await s.get("/api/v1/agents")).json()["total"] == 1
    assert (await s.get(f"/api/v1/agents/{agent['id']}")).json()["status"] == "archived"


async def test_agents_and_tasks_are_workspace_isolated(register) -> None:
    alice = await register("Alice Owner")
    bob = await register("Bob Owner")
    agent = await make_agent(alice)
    task = await make_task(alice, agent["id"])
    for method, url in [
        ("get", f"/api/v1/agents/{agent['id']}"),
        ("patch", f"/api/v1/agents/{agent['id']}"),
        ("delete", f"/api/v1/agents/{agent['id']}"),
        ("get", f"/api/v1/tasks/{task['id']}"),
        ("post", f"/api/v1/tasks/{task['id']}/execute"),
        ("delete", f"/api/v1/tasks/{task['id']}"),
    ]:
        kwargs = {"json": {"name": "x"}} if method == "patch" else {}
        r = await getattr(bob, method)(url, **kwargs)
        assert r.status_code == 404, (method, url, r.status_code)
    # Bob can't attach Alice's agent to his own task either.
    r = await bob.post("/api/v1/tasks", json={"name": "t", "instructions": "i", "agentId": agent["id"]})
    assert r.status_code == 404
    assert (await bob.get("/api/v1/tasks")).json()["total"] == 0


async def test_task_validation(register) -> None:
    s = await register("Tv Owner")
    agent = await make_agent(s)
    base = {"name": "t", "instructions": "do", "agentId": agent["id"]}
    for url in ("http://169.254.169.254/latest", "http://localhost:8000", "file:///etc/passwd", "http://10.1.2.3", "http://user:pw@example.com"):
        r = await s.post("/api/v1/tasks", json={**base, "targetUrl": url})
        assert r.status_code == 422, url
    r = await s.post("/api/v1/tasks", json={**base, "outputFormat": "structured"})
    assert r.status_code == 422
    r = await s.post("/api/v1/tasks", json={**base, "outputFormat": "structured", "outputSchema": {"type": "object", "properties": {"n": {"type": "integer"}}}})
    assert r.status_code == 201
    r = await s.post("/api/v1/tasks", json={**base, "inputs": [{"key": "a", "value": "1"}, {"key": "a", "value": "2"}]})
    assert r.status_code == 422


async def test_execute_is_idempotent_and_creates_execution_records(register, enqueued) -> None:
    s = await register("Ex Owner")
    cred = await make_credential(s)
    agent = await make_agent(s, cred["id"])
    task = await make_task(s, agent["id"])
    headers = {"Idempotency-Key": "run-abc-123456"}
    first = await s.post(f"/api/v1/tasks/{task['id']}/execute", headers=headers)
    assert first.status_code == 202 and first.json()["status"] == "queued"
    again = await s.post(f"/api/v1/tasks/{task['id']}/execute", headers=headers)
    assert again.status_code == 200 and again.json()["id"] == first.json()["id"]
    assert enqueued == [first.json()["id"]]
    # Without a key, a second run is refused while one is active.
    assert (await s.post(f"/api/v1/tasks/{task['id']}/execute")).status_code == 409
    assert (await s.get(f"/api/v1/tasks/{task['id']}")).json()["status"] == "queued"

    events = (await s.get(f"/api/v1/executions/{first.json()['id']}/events")).json()
    assert [e["event"] for e in events] == ["execution.queued"] and events[0]["seq"] == 1


async def test_execute_requires_credential_and_active_agent(register) -> None:
    s = await register("Need Owner")
    agent = await make_agent(s)  # no credential exists
    task = await make_task(s, agent["id"])
    r = await s.post(f"/api/v1/tasks/{task['id']}/execute")
    assert r.status_code == 422 and r.json()["error"]["code"] == "credential_missing"
    await make_credential(s)
    await s.post(f"/api/v1/agents/{agent['id']}/pause")
    r = await s.post(f"/api/v1/tasks/{task['id']}/execute")
    assert r.status_code == 409 and r.json()["error"]["code"] == "agent_paused"


async def test_cancel_queued_then_retry_creates_new_record(register) -> None:
    s = await register("Re Owner")
    cred = await make_credential(s)
    agent = await make_agent(s, cred["id"])
    task = await make_task(s, agent["id"], runImmediately=True)
    first_id = task["lastExecutionId"]
    assert task["status"] == "queued"
    # Retry is only valid after failure/cancellation.
    assert (await s.post(f"/api/v1/tasks/{task['id']}/retry")).status_code == 409
    r = await s.post(f"/api/v1/tasks/{task['id']}/cancel")
    assert r.status_code == 202 and r.json()["status"] == "cancelled"
    r = await s.post(f"/api/v1/tasks/{task['id']}/retry")
    assert r.status_code == 202
    second = r.json()
    assert second["id"] != first_id and second["retryOfId"] == first_id and second["attempt"] == 2
    history = (await s.get(f"/api/v1/tasks/{task['id']}/executions")).json()
    assert history["total"] == 2
    statuses = {e["id"]: e["status"] for e in history["items"]}
    assert statuses[first_id] == "cancelled"  # history preserved


async def test_execution_controls_validate_transitions(register) -> None:
    s = await register("Ctl Owner")
    cred = await make_credential(s)
    agent = await make_agent(s, cred["id"])
    task = await make_task(s, agent["id"], runImmediately=True)
    eid = task["lastExecutionId"]
    for action in ("pause", "resume", "approve", "release"):
        r = await s.post(f"/api/v1/executions/{eid}/control", json={"action": action})
        assert r.status_code == 409 and r.json()["error"]["code"] == "invalid_state_transition", action
    r = await s.post(f"/api/v1/executions/{eid}/control", json={"action": "stop"})
    assert r.status_code == 202 and r.json()["applied"] is True and r.json()["status"] == "cancelled"
    # Terminal: nothing more is allowed.
    r = await s.post(f"/api/v1/executions/{eid}/control", json={"action": "stop"})
    assert r.status_code == 409


async def test_schedule_and_unschedule(register) -> None:
    s = await register("Sch Owner")
    agent = await make_agent(s)
    task = await make_task(s, agent["id"])
    assert (await s.post(f"/api/v1/tasks/{task['id']}/schedule", json={"scheduledAt": "2001-01-01T00:00:00Z"})).status_code == 422
    r = await s.post(f"/api/v1/tasks/{task['id']}/schedule", json={"scheduledAt": "2099-01-01T00:00:00Z"})
    assert r.status_code == 200 and r.json()["status"] == "queued" and r.json()["scheduledAt"].startswith("2099")
    r = await s.delete(f"/api/v1/tasks/{task['id']}/schedule")
    assert r.json()["scheduledAt"] is None and r.json()["status"] == "draft"


async def test_task_list_filters_and_update_guard(register) -> None:
    s = await register("Tl Owner")
    cred = await make_credential(s)
    agent = await make_agent(s, cred["id"])
    t1 = await make_task(s, agent["id"], name="Scrape shop", priority="high")
    await make_task(s, agent["id"], name="Monitor prices", priority="low")
    page = (await s.get("/api/v1/tasks", params={"search": "shop"})).json()
    assert page["total"] == 1 and page["items"][0]["id"] == t1["id"]
    page = (await s.get("/api/v1/tasks", params={"sort": "-priority"})).json()
    assert page["items"][0]["priority"] == "high"
    await s.post(f"/api/v1/tasks/{t1['id']}/execute")
    assert (await s.patch(f"/api/v1/tasks/{t1['id']}", json={"name": "x"})).status_code == 409
    assert (await s.delete(f"/api/v1/tasks/{t1['id']}")).status_code == 409
