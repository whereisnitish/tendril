"""Workspace analytics from SQL aggregates over recorded data.

Nothing is estimated: token and cost figures are sums of what providers
reported, and stay null when nothing was reported.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import Date, cast, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ValidationFailedError
from app.core.permissions import Action
from app.core.security import now_utc
from app.db.enums import AgentStatus, BrowserSessionStatus, ExecutionStatus, TaskStatus, UsageKind
from app.db.models import Agent, BrowserSession, Execution, ExecutionEvent, Task, UsageRecord
from app.schemas.analytics import ActivityItem, AgentPerformance, DailyPoint, OverviewOut, ProviderUsage, SummaryOut, Totals
from app.services.context import WorkspaceContext
from app.websocket.events import EventType

RANGES = {"7d": 7, "14d": 14, "30d": 30, "90d": 90}
LIVE_SESSION = (BrowserSessionStatus.STARTING, BrowserSessionStatus.READY, BrowserSessionStatus.PAUSED, BrowserSessionStatus.TAKEOVER)
RUNNING = (ExecutionStatus.RUNNING, ExecutionStatus.PAUSED, ExecutionStatus.WAITING_FOR_APPROVAL)
ACTIVITY_EVENTS = (
    EventType.EXECUTION_STARTED,
    EventType.EXECUTION_COMPLETED,
    EventType.EXECUTION_FAILED,
    EventType.EXECUTION_CANCELLED,
    EventType.EXECUTION_WAITING_FOR_APPROVAL,
)


async def overview(db: AsyncSession, ctx: WorkspaceContext) -> OverviewOut:
    ctx.require(Action.VIEW)
    ws = ctx.workspace_id
    agents = (
        await db.execute(
            select(func.count(), func.count().filter(Agent.status == AgentStatus.ACTIVE)).where(Agent.workspace_id == ws, Agent.status != AgentStatus.ARCHIVED)
        )
    ).one()
    tasks = (
        await db.execute(
            select(func.count(), func.count().filter(Task.status == TaskStatus.COMPLETED), func.count().filter(Task.status == TaskStatus.FAILED)).where(
                Task.workspace_id == ws
            )
        )
    ).one()
    running = await db.scalar(select(func.count()).select_from(Execution).where(Execution.workspace_id == ws, Execution.status.in_(RUNNING)))
    sessions = (
        await db.execute(select(func.count(), func.count().filter(BrowserSession.status.in_(LIVE_SESSION))).where(BrowserSession.workspace_id == ws))
    ).one()
    return OverviewOut(
        total_agents=agents[0],
        active_agents=agents[1],
        total_tasks=tasks[0],
        tasks_completed=tasks[1],
        tasks_failed=tasks[2],
        executions_running=running or 0,
        live_browser_sessions=sessions[1],
        total_browser_sessions=sessions[0],
    )


def resolve_range(range_: str | None, start: datetime | None, end: datetime | None) -> tuple[datetime, datetime]:
    """[start, end) in UTC. Explicit from/to win over `range`; ranges start at midnight UTC."""
    if start or end:
        end = (end or now_utc()).astimezone(UTC)
        start = (start or end - timedelta(days=30)).astimezone(UTC)
        if start >= end:
            raise ValidationFailedError("`from` must be before `to`", code="invalid_range")
        if end - start > timedelta(days=366):
            raise ValidationFailedError("The range can't exceed 366 days", code="invalid_range")
        return start, end
    days = RANGES.get(range_ or "30d")
    if days is None:
        raise ValidationFailedError(f"range must be one of {sorted(RANGES)}", code="invalid_range")
    today = now_utc().replace(hour=0, minute=0, second=0, microsecond=0)
    return today - timedelta(days=days - 1), today + timedelta(days=1)


def _seconds(ms: Any) -> float | None:
    return round(float(ms) / 1000, 1) if ms is not None else None


async def summary(db: AsyncSession, ctx: WorkspaceContext, range_: str | None, start: datetime | None, end: datetime | None) -> SummaryOut:
    ctx.require(Action.VIEW)
    start, end = resolve_range(range_, start, end)
    scope = (Execution.workspace_id == ctx.workspace_id, Execution.created_at >= start, Execution.created_at < end)
    completed = Execution.status == ExecutionStatus.COMPLETED
    agg = (
        func.count(),
        func.count().filter(completed),
        func.count().filter(Execution.status == ExecutionStatus.FAILED),
        func.count().filter(Execution.status == ExecutionStatus.CANCELLED),
        func.avg(Execution.duration_ms).filter(completed),
        func.sum(Execution.input_tokens),
        func.sum(Execution.output_tokens),
        func.sum(Execution.cost_usd),
    )

    t = (await db.execute(select(*agg).where(*scope))).one()
    browser_seconds = await db.scalar(
        select(func.coalesce(func.sum(UsageRecord.quantity), 0)).where(
            UsageRecord.workspace_id == ctx.workspace_id,
            UsageRecord.kind == UsageKind.BROWSER_SECONDS,
            UsageRecord.created_at >= start,
            UsageRecord.created_at < end,
        )
    )
    totals = Totals(
        executions=t[0], succeeded=t[1], failed=t[2], cancelled=t[3], avg_duration_seconds=_seconds(t[4]),
        input_tokens=t[5], output_tokens=t[6], cost_usd=t[7], browser_seconds=int(browser_seconds or 0),
    )

    day = cast(func.timezone("UTC", Execution.created_at), Date)
    rows = {r[0]: r for r in (await db.execute(select(day, *agg).where(*scope).group_by(day))).all()}
    daily: list[DailyPoint] = []
    cursor = start.date()
    while cursor < end.date() or (cursor == end.date() and end.time() != datetime.min.time()):
        r = rows.get(cursor)
        daily.append(
            DailyPoint(
                date=cursor,
                executions=r[1] if r else 0,
                succeeded=r[2] if r else 0,
                failed=r[3] if r else 0,
                cancelled=r[4] if r else 0,
                avg_duration_seconds=_seconds(r[5]) if r else None,
                input_tokens=r[6] if r else None,
                output_tokens=r[7] if r else None,
                cost_usd=r[8] if r else None,
            )
        )
        cursor += timedelta(days=1)

    prov = await db.execute(
        select(Execution.provider, Execution.model, func.count(), func.sum(Execution.input_tokens), func.sum(Execution.output_tokens), func.sum(Execution.cost_usd))
        .where(*scope)
        .group_by(Execution.provider, Execution.model)
        .order_by(func.count().desc())
    )
    providers = [ProviderUsage(provider=p, model=m, executions=n, input_tokens=i, output_tokens=o, cost_usd=c) for p, m, n, i, o, c in prov.all()]

    ag = await db.execute(
        select(Agent.id, Agent.name, *agg[:3], agg[4], agg[5], agg[6])
        .join(Agent, Agent.id == Execution.agent_id)
        .where(*scope)
        .group_by(Agent.id, Agent.name)
        .order_by(func.count().desc())
    )
    agents = []
    for agent_id, name, n, ok, failed, avg_ms, tin, tout in ag.all():
        finished = ok + failed
        agents.append(
            AgentPerformance(
                agent_id=agent_id, name=name, executions=n, completed=ok, failed=failed,
                success_rate=round(ok / finished, 4) if finished else None, avg_duration_seconds=_seconds(avg_ms), input_tokens=tin, output_tokens=tout,
            )
        )
    return SummaryOut(range_start=start, range_end=end, totals=totals, daily=daily, providers=providers, agents=agents)


async def activity(db: AsyncSession, ctx: WorkspaceContext, limit: int) -> list[ActivityItem]:
    ctx.require(Action.VIEW)
    rows = await db.execute(
        select(ExecutionEvent, Execution.task_id, Task.name, Execution.agent_id, Agent.name)
        .join(Execution, Execution.id == ExecutionEvent.execution_id)
        .join(Task, Task.id == Execution.task_id)
        .join(Agent, Agent.id == Execution.agent_id)
        .where(ExecutionEvent.workspace_id == ctx.workspace_id, ExecutionEvent.type.in_(ACTIVITY_EVENTS))
        .order_by(ExecutionEvent.id.desc())
        .limit(limit)
    )
    return [
        ActivityItem(event=e.type, execution_id=e.execution_id, task_id=task_id, task_name=task_name, agent_id=agent_id, agent_name=agent_name, timestamp=e.created_at, data=e.data)
        for e, task_id, task_name, agent_id, agent_name in rows.all()
    ]
