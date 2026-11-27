from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from app.schemas.common import CamelModel


class OverviewOut(CamelModel):
    total_agents: int
    active_agents: int
    total_tasks: int
    tasks_completed: int
    tasks_failed: int
    executions_running: int
    live_browser_sessions: int
    total_browser_sessions: int


class Totals(CamelModel):
    executions: int
    succeeded: int
    failed: int
    cancelled: int
    avg_duration_seconds: float | None
    #: Null when no provider reported usage in the range (never estimated).
    input_tokens: int | None
    output_tokens: int | None
    cost_usd: Decimal | None
    browser_seconds: int


class DailyPoint(CamelModel):
    date: date
    executions: int
    succeeded: int
    failed: int
    cancelled: int
    avg_duration_seconds: float | None
    input_tokens: int | None
    output_tokens: int | None
    cost_usd: Decimal | None


class ProviderUsage(CamelModel):
    provider: str | None
    model: str | None
    executions: int
    input_tokens: int | None
    output_tokens: int | None
    cost_usd: Decimal | None


class AgentPerformance(CamelModel):
    agent_id: uuid.UUID
    name: str
    executions: int
    completed: int
    failed: int
    success_rate: float | None
    avg_duration_seconds: float | None
    input_tokens: int | None
    output_tokens: int | None


class SummaryOut(CamelModel):
    range_start: datetime
    range_end: datetime
    totals: Totals
    daily: list[DailyPoint]
    providers: list[ProviderUsage]
    agents: list[AgentPerformance]


class ActivityItem(CamelModel):
    event: str
    execution_id: uuid.UUID
    task_id: uuid.UUID
    task_name: str
    agent_id: uuid.UUID
    agent_name: str
    timestamp: datetime
    data: dict[str, Any]
