from __future__ import annotations

import uuid
from datetime import timedelta
from decimal import Decimal

import pytest

from app.core.security import now_utc
from app.db.enums import AgentStatus, BrowserSessionStatus, ExecutionStatus, UsageKind
from app.db.models import Agent, BrowserSession, Execution, ExecutionEvent, UsageRecord
from app.db.session import get_sessionmaker
from app.services.executions import service as execution_service
from tests.helpers import make_agent, make_task


@pytest.fixture(autouse=True)
def no_broker(monkeypatch):
    monkeypatch.setattr(execution_service, "enqueue_execution", lambda eid, countdown=None: f"celery-{eid}")


async def seed(s) -> dict:  # noqa: ANN001
    """Known executions: today (2 completed with tokens, 1 failed), 3 days ago (1 completed, no usage), 40 days ago (outside 30d)."""
    agent = await make_agent(s, name="Analyst")
    task = await make_task(s, agent["id"])
    ws, task_id, agent_id = uuid.UUID(s.workspace_id), uuid.UUID(task["id"]), uuid.UUID(agent["id"])
    today = now_utc().replace(hour=12, minute=0, second=0, microsecond=0)
    if today > now_utc():
        today -= timedelta(days=1)
    rows = [
        (today, ExecutionStatus.COMPLETED, 10_000, 100, 20, Decimal("0.010000"), "openai", "gpt-4.1"),
        (today, ExecutionStatus.COMPLETED, 30_000, 300, 40, None, "openai", "gpt-4.1"),
        (today, ExecutionStatus.FAILED, 5_000, None, None, None, "openai", "gpt-4.1"),
        (today - timedelta(days=3), ExecutionStatus.COMPLETED, 20_000, None, None, None, "anthropic", "claude-sonnet-4-5"),
        (today - timedelta(days=40), ExecutionStatus.COMPLETED, 1_000, 999, 999, Decimal("9"), "openai", "gpt-4.1"),
    ]
    ids = []
    async with get_sessionmaker()() as db:
        for created, status, dur, tin, tout, cost, prov, model in rows:
            e = Execution(
                workspace_id=ws, task_id=task_id, agent_id=agent_id, status=status, created_at=created, duration_ms=dur,
                input_tokens=tin, output_tokens=tout, cost_usd=cost, provider=prov, model=model, state={}, config_snapshot={},
            )
            db.add(e)
            await db.flush()
            ids.append(e.id)
            db.add(ExecutionEvent(execution_id=e.id, workspace_id=ws, seq=1, type="execution.started", data={}, created_at=created))
            db.add(ExecutionEvent(execution_id=e.id, workspace_id=ws, seq=2, type=f"execution.{status.value}", data={}, created_at=created + timedelta(seconds=dur // 1000)))
            db.add(ExecutionEvent(execution_id=e.id, workspace_id=ws, seq=3, type="tool.called", data={}, created_at=created))
        db.add(BrowserSession(workspace_id=ws, execution_id=ids[0], status=BrowserSessionStatus.READY, viewport={}))
        db.add(BrowserSession(workspace_id=ws, execution_id=ids[1], status=BrowserSessionStatus.CLOSED, viewport={}))
        db.add(UsageRecord(workspace_id=ws, execution_id=ids[0], kind=UsageKind.BROWSER_SECONDS, quantity=42, created_at=today))
        (await db.get(Agent, agent_id)).status = AgentStatus.ACTIVE
        await db.commit()
    return {"agent": agent, "task": task, "today": today}


async def test_overview_counts(register) -> None:
    s = await register("Ov Owner")
    await seed(s)
    await make_agent(s, name="Archived")
    second = (await s.get("/api/v1/agents")).json()["items"][0]
    await s.delete(f"/api/v1/agents/{second['id']}")
    body = (await s.get("/api/v1/analytics/overview")).json()
    assert body["totalAgents"] == 1 and body["activeAgents"] == 1
    assert body["totalTasks"] == 1
    assert body["liveBrowserSessions"] == 1 and body["totalBrowserSessions"] == 2
    assert body["executionsRunning"] == 0


async def test_summary_totals_and_zero_filled_days(register) -> None:
    s = await register("Sum Owner")
    data = await seed(s)
    body = (await s.get("/api/v1/analytics/summary", params={"range": "7d"})).json()
    t = body["totals"]
    assert (t["executions"], t["succeeded"], t["failed"], t["cancelled"]) == (4, 3, 1, 0)
    assert t["avgDurationSeconds"] == 20.0  # completed only: (10 + 30 + 20) / 3
    assert (t["inputTokens"], t["outputTokens"]) == (400, 60)
    assert Decimal(str(t["costUsd"])) == Decimal("0.01")  # only the reported cost
    assert t["browserSeconds"] == 42

    days = body["daily"]
    assert len(days) == 7 and [d["date"] for d in days] == sorted(d["date"] for d in days)
    by_date = {d["date"]: d for d in days}
    today = by_date[data["today"].date().isoformat()]
    assert (today["executions"], today["succeeded"], today["failed"]) == (3, 2, 1)
    three = by_date[(data["today"] - timedelta(days=3)).date().isoformat()]
    assert three["executions"] == 1 and three["inputTokens"] is None and three["costUsd"] is None
    empty = [d for d in days if d["executions"] == 0]
    assert len(empty) == 5 and all(d["avgDurationSeconds"] is None for d in empty)

    providers = {(p["provider"], p["model"]): p for p in body["providers"]}
    assert providers[("openai", "gpt-4.1")]["executions"] == 3
    assert providers[("anthropic", "claude-sonnet-4-5")]["costUsd"] is None
    agent = body["agents"][0]
    assert agent["name"] == "Analyst" and agent["executions"] == 4 and agent["successRate"] == 0.75


async def test_cost_null_when_never_reported(register) -> None:
    s = await register("Null Owner")
    agent = await make_agent(s)
    task = await make_task(s, agent["id"])
    async with get_sessionmaker()() as db:
        db.add(Execution(workspace_id=uuid.UUID(s.workspace_id), task_id=uuid.UUID(task["id"]), agent_id=uuid.UUID(agent["id"]), status=ExecutionStatus.COMPLETED, duration_ms=1000, state={}, config_snapshot={}))
        await db.commit()
    t = (await s.get("/api/v1/analytics/summary", params={"range": "7d"})).json()["totals"]
    assert t["executions"] == 1 and t["inputTokens"] is None and t["outputTokens"] is None and t["costUsd"] is None


async def test_explicit_range_and_validation(register) -> None:
    s = await register("Rng Owner")
    await seed(s)
    body = (await s.get("/api/v1/analytics/summary", params={"range": "90d"})).json()
    assert body["totals"]["executions"] == 5 and len(body["daily"]) == 90
    assert (await s.get("/api/v1/analytics/summary", params={"range": "1y"})).status_code == 422
    r = await s.get("/api/v1/analytics/summary", params={"from": "2026-02-01T00:00:00Z", "to": "2026-01-01T00:00:00Z"})
    assert r.status_code == 422


async def test_activity_feed(register) -> None:
    s = await register("Act Owner")
    await seed(s)
    items = (await s.get("/api/v1/analytics/activity", params={"limit": 50})).json()
    assert len(items) == 10  # 5 executions × (started + terminal); tool events excluded
    assert {i["event"] for i in items} == {"execution.started", "execution.completed", "execution.failed"}
    assert items[0]["taskName"] == "Collect products" and items[0]["agentName"] == "Analyst"
    assert len((await s.get("/api/v1/analytics/activity", params={"limit": 3})).json()) == 3


async def test_analytics_are_workspace_scoped(register) -> None:
    alice = await register("Alice Owner")
    bob = await register("Bob Owner")
    await seed(alice)
    assert (await bob.get("/api/v1/analytics/summary")).json()["totals"]["executions"] == 0
    assert (await bob.get("/api/v1/analytics/activity")).json() == []
    assert (await bob.get("/api/v1/analytics/overview")).json()["totalTasks"] == 0
    assert (await bob.get("/api/v1/analytics/overview", workspace_id=alice.workspace_id)).status_code == 404
