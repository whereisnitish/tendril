"""Execution records, history queries and user controls (pause/resume/stop/...)."""

from __future__ import annotations

import json
import uuid
from typing import Any

from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError, NotFoundError, ValidationFailedError
from app.core.permissions import Action
from app.core.security import now_utc
from app.db.enums import AgentStatus, BrowserSessionStatus, ExecutionStatus, ExecutionTrigger, TERMINAL_EXECUTION_STATUSES
from app.db.models import Agent, BrowserSession, Execution, ExecutionArtifact, ExecutionEvent, ExecutionLog, Task
from app.schemas.common import Page, PageParams
from app.schemas.executions import (
    ArtifactOut,
    ControlAccepted,
    ExecutionDetail,
    ExecutionEventOut,
    ExecutionListQuery,
    ExecutionLogOut,
    ExecutionOut,
)
from app.services.agents.service import to_out as agent_to_out
from app.services.context import WorkspaceContext
from app.services.executions import state_machine as sm
from app.services.executions.events import emit_event
from app.services.llm.resolver import pick_credential
from app.websocket.events import EventType, control_channel
from app.workers.dispatch import enqueue_execution

ACTIVE = (ExecutionStatus.QUEUED, ExecutionStatus.RUNNING, ExecutionStatus.PAUSED, ExecutionStatus.WAITING_FOR_APPROVAL)


async def get_execution(db: AsyncSession, ctx: WorkspaceContext, execution_id: uuid.UUID) -> Execution:
    execution = await db.scalar(select(Execution).where(Execution.id == execution_id, Execution.workspace_id == ctx.workspace_id))
    if execution is None:
        raise NotFoundError("Execution not found")
    return execution


def _out(e: Execution, task_name: str | None = None) -> ExecutionOut:
    out = ExecutionOut.model_validate(e)
    out.task_name = task_name
    out.current_url = (e.state or {}).get("currentUrl")
    out.progress = (e.state or {}).get("progress")
    return out


async def get_detail(db: AsyncSession, ctx: WorkspaceContext, execution_id: uuid.UUID) -> ExecutionDetail:
    e = await get_execution(db, ctx, execution_id)
    task_name = await db.scalar(select(Task.name).where(Task.id == e.task_id))
    session_id = await db.scalar(select(BrowserSession.id).where(BrowserSession.execution_id == e.id))
    base = _out(e, task_name).model_dump()
    return ExecutionDetail(**base, output=e.output, state=e.state, config_snapshot=e.config_snapshot, browser_session_id=session_id)


async def list_executions(db: AsyncSession, ctx: WorkspaceContext, q: ExecutionListQuery, page: PageParams) -> Page[ExecutionOut]:
    stmt = select(Execution, Task.name).join(Task, Task.id == Execution.task_id).where(Execution.workspace_id == ctx.workspace_id)
    if q.status:
        stmt = stmt.where(Execution.status == q.status)
    if q.agent_id:
        stmt = stmt.where(Execution.agent_id == q.agent_id)
    if q.task_id:
        stmt = stmt.where(Execution.task_id == q.task_id)
    if q.search:
        stmt = stmt.where(func.lower(Task.name).like(f"%{q.search.strip().lower()}%"))
    if q.created_from:
        stmt = stmt.where(Execution.created_at >= q.created_from)
    if q.created_to:
        stmt = stmt.where(Execution.created_at <= q.created_to)
    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = (await db.execute(stmt.order_by(Execution.created_at.desc(), Execution.id).offset(page.offset).limit(page.page_size))).all()
    return Page(items=[_out(e, name) for e, name in rows], total=total, page=page.page, page_size=page.page_size)


async def list_events(db: AsyncSession, ctx: WorkspaceContext, execution_id: uuid.UUID, after_seq: int = 0, limit: int = 500) -> list[ExecutionEventOut]:
    await get_execution(db, ctx, execution_id)
    rows = await db.scalars(
        select(ExecutionEvent).where(ExecutionEvent.execution_id == execution_id, ExecutionEvent.seq > after_seq).order_by(ExecutionEvent.seq).limit(limit)
    )
    return [ExecutionEventOut.model_validate(r) for r in rows]


async def list_logs(db: AsyncSession, ctx: WorkspaceContext, execution_id: uuid.UUID, after_id: int = 0, limit: int = 500) -> list[ExecutionLogOut]:
    await get_execution(db, ctx, execution_id)
    rows = await db.scalars(
        select(ExecutionLog).where(ExecutionLog.execution_id == execution_id, ExecutionLog.id > after_id).order_by(ExecutionLog.id).limit(limit)
    )
    return [ExecutionLogOut.model_validate(r) for r in rows]


async def list_artifacts(db: AsyncSession, ctx: WorkspaceContext, execution_id: uuid.UUID) -> list[ArtifactOut]:
    await get_execution(db, ctx, execution_id)
    rows = await db.scalars(select(ExecutionArtifact).where(ExecutionArtifact.execution_id == execution_id).order_by(ExecutionArtifact.created_at))
    return [ArtifactOut.model_validate(r) for r in rows]


def _config_snapshot(agent: Agent, task: Task) -> dict[str, Any]:
    agent_cfg = agent_to_out(agent).model_dump(mode="json", by_alias=True, exclude={"stats"})
    return {
        "agent": agent_cfg,
        "task": {
            "id": str(task.id),
            "name": task.name,
            "instructions": task.instructions,
            "targetUrl": task.target_url,
            "inputs": {i.key: i.value for i in task.inputs},
            "outputFormat": task.output_format.value,
            "outputSchema": task.output_schema,
            "timeoutSeconds": task.timeout_seconds,
            "maxRetries": task.max_retries,
        },
    }


async def ensure_agent_runnable(db: AsyncSession, agent: Agent) -> None:
    if agent.status == AgentStatus.ARCHIVED:
        raise ValidationFailedError("This agent has been deleted", code="agent_archived")
    if agent.status == AgentStatus.PAUSED:
        raise ConflictError("This agent is paused. Resume it to run tasks.", code="agent_paused")
    cred = await pick_credential(db, agent.workspace_id, agent.llm_provider_id, agent.credential_id)
    if cred is None:
        raise ValidationFailedError("No API key is configured for this agent's provider", code="credential_missing")


async def create_execution(
    db: AsyncSession,
    redis: Redis | None,
    *,
    workspace_id: uuid.UUID,
    task: Task,
    agent: Agent,
    user_id: uuid.UUID | None,
    trigger: ExecutionTrigger,
    idempotency_key: str | None = None,
    retry_of: Execution | None = None,
    workflow_execution_id: uuid.UUID | None = None,
    workflow_node_id: uuid.UUID | None = None,
    countdown: float | None = None,
    enqueue: bool = True,
) -> tuple[Execution, bool]:
    """Create and enqueue an execution. Returns (execution, created).

    With an idempotency key, a repeated request returns the original execution.
    """
    if idempotency_key:
        existing = await db.scalar(select(Execution).where(Execution.workspace_id == workspace_id, Execution.idempotency_key == idempotency_key))
        if existing is not None:
            if existing.task_id != task.id:
                raise ConflictError("Idempotency key was already used for a different task", code="idempotency_key_reused")
            return existing, False

    attempt = (await db.scalar(select(func.count()).select_from(Execution).where(Execution.task_id == task.id)) or 0) + 1
    execution = Execution(
        workspace_id=workspace_id,
        task_id=task.id,
        agent_id=agent.id,
        created_by_id=user_id,
        trigger=trigger,
        idempotency_key=idempotency_key,
        retry_of_id=retry_of.id if retry_of else None,
        workflow_execution_id=workflow_execution_id,
        workflow_node_id=workflow_node_id,
        attempt=attempt,
        status=ExecutionStatus.QUEUED,
        queued_at=now_utc(),
        provider=agent.llm_provider_id,
        model=agent.llm_model,
        config_snapshot=_config_snapshot(agent, task),
        state={},
    )
    db.add(execution)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise ConflictError("Duplicate request (idempotency key in use)", code="idempotency_conflict") from exc
    task.last_execution_id = execution.id
    task.status = sm.TASK_STATUS_FOR[ExecutionStatus.QUEUED]
    await db.commit()
    await emit_event(db, redis, execution.id, workspace_id, EventType.EXECUTION_QUEUED, {"taskId": str(task.id), "trigger": trigger.value, "attempt": attempt})
    if enqueue:
        execution.celery_task_id = enqueue_execution(execution.id, countdown=countdown)
        await db.commit()
    return execution, True


async def _takeover_active(db: AsyncSession, execution_id: uuid.UUID) -> bool:
    status = await db.scalar(select(BrowserSession.status).where(BrowserSession.execution_id == execution_id))
    return status == BrowserSessionStatus.TAKEOVER


async def request_control(
    db: AsyncSession, redis: Redis, ctx: WorkspaceContext, execution_id: uuid.UUID, action: str, reason: str | None = None
) -> ControlAccepted:
    """Validate a control request and hand it to the worker.

    Only a queued execution is changed here directly (no worker owns it yet).
    Everything else is applied by the worker at its next safe point, so
    pausing really pauses the agent loop rather than just flipping a column.
    """
    ctx.require(Action.CONTROL_EXECUTIONS)
    execution = await get_execution(db, ctx, execution_id)
    sm.validate_control(action, execution.status, takeover_active=await _takeover_active(db, execution.id))

    if action == sm.ControlAction.STOP and execution.status == ExecutionStatus.QUEUED:
        if await sm.transition(db, execution, ExecutionStatus.CANCELLED, from_statuses={ExecutionStatus.QUEUED}, error_code="cancelled", error_message=reason or "Cancelled before start"):
            await emit_event(db, redis, execution.id, execution.workspace_id, EventType.EXECUTION_CANCELLED, {"reason": reason or "Cancelled before start", "by": str(ctx.user_id)})
            return ControlAccepted(action=action, status=ExecutionStatus.CANCELLED, applied=True)
        await db.refresh(execution)  # the worker claimed it meanwhile: fall through to the worker path

    message = {"action": action, "reason": reason, "userId": str(ctx.user_id), "requestedAt": now_utc().isoformat()}
    # A list (durable until consumed) plus a pub/sub wake-up for the worker.
    await redis.rpush(f"{control_channel(str(execution.id))}:queue", json.dumps(message))
    await redis.expire(f"{control_channel(str(execution.id))}:queue", 24 * 3600)
    await redis.publish(control_channel(str(execution.id)), json.dumps(message))
    await emit_event(db, redis, execution.id, execution.workspace_id, EventType.EXECUTION_CONTROL_REQUESTED, {"action": action, "by": str(ctx.user_id)})
    return ControlAccepted(action=action, status=execution.status, applied=False)


def is_terminal(status: ExecutionStatus) -> bool:
    return status in TERMINAL_EXECUTION_STATUSES
