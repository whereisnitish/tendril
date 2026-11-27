from __future__ import annotations


from app.core.config import get_settings
from tests.helpers import make_agent, make_credential


async def test_defaults(register) -> None:
    s = await register("Set Owner")
    body = (await s.get("/api/v1/settings")).json()
    platform = get_settings()
    assert body["timezone"] == "UTC" and body["defaultProvider"] is None
    assert body["notifications"] == {"taskFailures": True, "approvalRequests": True, "weeklyDigest": False}
    assert body["limits"]["maxConcurrentExecutions"] == platform.max_concurrent_executions_per_workspace
    assert body["limits"]["maxExecutionTimeoutSeconds"] == platform.execution_max_timeout_seconds
    assert body["security"] == {"requireApprovalForSensitiveActions": True, "allowJsExecution": False, "allowedDomains": []}


async def test_deep_merge_keeps_untouched_fields(register) -> None:
    s = await register("Merge Owner")
    r = await s.patch("/api/v1/settings", json={"timezone": "Europe/Berlin", "notifications": {"weeklyDigest": True}})
    assert r.status_code == 200
    r = await s.patch("/api/v1/settings", json={"notifications": {"taskFailures": False}, "limits": {"monthlyTokenBudget": 500000}})
    body = r.json()
    assert body["timezone"] == "Europe/Berlin"
    assert body["notifications"] == {"taskFailures": False, "approvalRequests": True, "weeklyDigest": True}
    assert body["limits"]["monthlyTokenBudget"] == 500000
    assert (await s.get("/api/v1/settings")).json() == body


async def test_validation(register) -> None:
    s = await register("Val Owner")
    other = await register("Other Owner")
    foreign = await make_credential(other)
    platform = get_settings()
    cases = [
        ({"timezone": "Mars/Olympus"}, "validation_error"),
        ({"limits": {"maxConcurrentExecutions": platform.max_concurrent_executions_per_workspace + 1}}, "limit_exceeds_platform"),
        ({"limits": {"maxExecutionTimeoutSeconds": platform.execution_max_timeout_seconds + 1}}, "limit_exceeds_platform"),
        ({"defaultCredentialId": foreign["id"]}, "credential_not_found"),
        ({"defaultProvider": "nope"}, "unknown_provider"),
        ({"security": {"allowedDomains": ["not a domain"]}}, "validation_error"),
    ]
    for body, code in cases:
        r = await s.patch("/api/v1/settings", json=body)
        assert r.status_code == 422 and r.json()["error"]["code"] == code, body
    own = await make_credential(s)
    r = await s.patch("/api/v1/settings", json={"defaultCredentialId": own["id"], "defaultProvider": "openai", "limits": {"maxConcurrentExecutions": 1}})
    assert r.status_code == 200 and r.json()["limits"]["maxConcurrentExecutions"] == 1


async def test_platform_limit_caps_stored_value(register, monkeypatch) -> None:
    s = await register("Cap Owner")
    await s.patch("/api/v1/settings", json={"limits": {"maxConcurrentExecutions": 4}})
    monkeypatch.setattr(get_settings(), "max_concurrent_executions_per_workspace", 2)
    assert (await s.get("/api/v1/settings")).json()["limits"]["maxConcurrentExecutions"] == 2


async def test_members_cannot_change_settings(register) -> None:
    owner = await register("Own Owner")
    member = await register("Mem Member")
    await owner.post("/api/v1/workspaces/current/members", json={"email": member.email, "role": "member"})
    assert (await member.get("/api/v1/settings", workspace_id=owner.workspace_id)).status_code == 200
    r = await member.patch("/api/v1/settings", json={"timezone": "UTC"}, workspace_id=owner.workspace_id)
    assert r.status_code == 403


async def test_js_execution_policy_enforced(register) -> None:
    s = await register("Js Owner")
    body = {"name": "JS", "llm": {"provider": "openai", "model": "gpt-4.1"}, "toolPermissions": {"execute_js": True}}
    r = await s.post("/api/v1/agents", json=body)
    assert r.status_code == 422 and r.json()["error"]["code"] == "js_execution_disabled"
    await s.patch("/api/v1/settings", json={"security": {"allowJsExecution": True}})
    assert (await s.post("/api/v1/agents", json=body)).status_code == 201


async def test_allowed_domains_enforced_on_tasks(register) -> None:
    s = await register("Dom Owner")
    agent = await make_agent(s)
    await s.patch("/api/v1/settings", json={"security": {"allowedDomains": ["example.com"]}})
    base = {"name": "t", "instructions": "i", "agentId": agent["id"]}
    for url in ("https://example.com/x", "https://shop.example.com"):
        assert (await s.post("/api/v1/tasks", json={**base, "targetUrl": url})).status_code == 201, url
    for url in ("https://example.org", "https://badexample.com", "https://example.com.evil.net"):
        r = await s.post("/api/v1/tasks", json={**base, "targetUrl": url})
        assert r.status_code == 422 and r.json()["error"]["code"] == "domain_not_allowed", url
    task = (await s.post("/api/v1/tasks", json={**base, "targetUrl": "https://example.com"})).json()
    r = await s.patch(f"/api/v1/tasks/{task['id']}", json={"targetUrl": "https://other.net"})
    assert r.status_code == 422


async def test_settings_are_workspace_scoped(register) -> None:
    alice = await register("Alice Owner")
    bob = await register("Bob Owner")
    await alice.patch("/api/v1/settings", json={"timezone": "Asia/Tokyo"})
    assert (await bob.get("/api/v1/settings")).json()["timezone"] == "UTC"
    assert (await bob.get("/api/v1/settings", workspace_id=alice.workspace_id)).status_code == 404
