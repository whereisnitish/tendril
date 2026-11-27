"""Task management and execution entry points."""

from __future__ import annotations

import uuid

from redis.asyncio import Redis
from sqlalchemy import case, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError, NotFoundError, ValidationFailedError
from app.core.permissions import Action
from app.core.security import now_utc
from app.db.enums import ExecutionStatus, ExecutionTrigger, OutputFormat, TaskPriority, TaskStatus
from app.db.models import Agent, Execution, Task, TaskInput
from app.schemas.common import Page, PageParams
from app.schemas.executions import ExecutionOut
from app.schemas.tasks import TaskCreate, TaskInputOut, TaskListQuery, TaskOut, TaskOutput, TaskUpdate
from app.services.agents.service import get_agent
from app.services.context import WorkspaceContext
from app.services.executions import service as executions
from app.services.executions.service import ACTIVE

PRIORITY_ORDER = case(
    {TaskPriority.LOW: 0, TaskPriority.MEDIUM: 1, TaskPriority.HIGH: 2, TaskPriority.URGENT: 3}, value=Task.priority
)


def to_out(task: Task, last: Execution | None = None) -> TaskOut:
    out = TaskOut(
        id=task.id,
        name=task.name,
        description=task.description,
        instructions=task.instructions,
        target_url=task.target_url,
        agent_id=task.agent_id,
        inputs=[TaskInputOut(key=i.key, value=i.value) for i in task.inputs],
        priority=task.priority,
        max_retries=task.max_retries,
        timeout_seconds=task.timeout_seconds,
        output_format=task.output_format,
        output_schema=task.output_schema,
        scheduled_at=task.scheduled_at,
        status=task.status,
        last_execution_id=task.last_execution_id,
        created_by_id=task.created_by_id,
        created_at=task.created_at,
        updated_at=task.updated_at,
    )
    if last is not None:
        out.last_execution = executions._out(last, task.name)  # noqa: SLF001
    return out


async def get_task(db: AsyncSession, ctx: WorkspaceContext, task_id: uuid.UUID) -> Task:
    task = await db.scalar(select(Task).where(Task.id == task_id, Task.workspace_id == ctx.workspace_id))
    if task is None:
        raise NotFoundError("Task not found")
    return task


async def _last_executions(db: AsyncSession, tasks: list[Task]) -> dict[uuid.UUID, Execution]:
    ids = [t.last_execution_id for t in tasks if t.last_execution_id]
    if not ids:
        return {}
    return {e.id: e for e in await db.scalars(select(Execution).where(Execution.id.in_(ids)))}


async def get_task_out(db: AsyncSession, ctx: WorkspaceContext, task_id: uuid.UUID) -> TaskOut:
    task = await get_task(db, ctx, task_id)
    last = (await _last_executions(db, [task])).get(task.last_execution_id) if task.last_execution_id else None
    return to_out(task, last)


def _check_domain(ctx: WorkspaceContext, url: str | None) -> None:
    """Enforce the workspace's optional domain allowlist (Settings → Security)."""
    from app.services.settings.service import effective, host_allowed

    if url and not host_allowed(url, effective(ctx.workspace.settings).security.allowed_domains):
        raise ValidationFailedError("This domain isn't in the workspace's allowed domains", code="domain_not_allowed")


def _future(dt) -> None:  # noqa: ANN001
    if dt is not None and dt <= now_utc():
        raise ValidationFailedError("scheduledAt must be in the future", code="schedule_in_past")


async def create_task(db: AsyncSession, redis: Redis, ctx: WorkspaceContext, body: TaskCreate, idempotency_key: str | None) -> tuple[TaskOut, bool]:
    ctx.require(Action.MANAGE_TASKS)
    if idempotency_key:
        existing = await db.scalar(select(Task).where(Task.workspace_id == ctx.workspace_id, Task.idempotency_key == idempotency_key))
        if existing is not None:
            return await get_task_out(db, ctx, existing.id), False
    agent = await get_agent(db, ctx, body.agent_id, include_archived=False)
    _future(body.scheduled_at)
    _check_domain(ctx, body.target_url)
    task = Task(
        workspace_id=ctx.workspace_id,
        agent_id=agent.id,
        created_by_id=ctx.user_id,
        name=body.name.strip(),
        description=body.description,
        instructions=body.instructions,
        target_url=body.target_url,
        priority=body.priority,
        max_retries=body.max_retries,
        timeout_seconds=body.timeout_seconds,
        output_format=body.output_format,
        output_schema=body.output_schema,
        scheduled_at=body.scheduled_at,
        status=TaskStatus.QUEUED if body.scheduled_at else TaskStatus.DRAFT,
        idempotency_key=idempotency_key,
        inputs=[TaskInput(key=i.key, value=i.value, position=n) for n, i in enumerate(body.inputs)],
    )
    db.add(task)
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise ConflictError("Duplicate request (idempotency key in use)", code="idempotency_conflict") from exc
    await db.refresh(task)
    if body.run_immediately and not body.scheduled_at:
        await execute_task(db, redis, ctx, task.id, idempotency_key=f"create:{idempotency_key}" if idempotency_key else None)
        await db.refresh(task)
    return await get_task_out(db, ctx, task.id), True


async def _ensure_not_running(db: AsyncSession, task: Task) -> None:
    active = await db.scalar(select(func.count()).select_from(Execution).where(Execution.task_id == task.id, Execution.status.in_(ACTIVE)))
    if active:
        raise ConflictError("This task has an active execution", code="task_running")


async def update_task(db: AsyncSession, ctx: WorkspaceContext, task_id: uuid.UUID, body: TaskUpdate) -> TaskOut:
    ctx.require(Action.MANAGE_TASKS)
    task = await get_task(db, ctx, task_id)
    await _ensure_not_running(db, task)
    if body.agent_id is not None:
        task.agent_id = (await get_agent(db, ctx, body.agent_id, include_archived=False)).id
    for field in ("name", "description", "instructions", "priority", "max_retries", "timeout_seconds", "output_format"):
        value = getattr(body, field)
        if field in body.model_fields_set and value is not None:
            setattr(task, field, value)
    if "target_url" in body.model_fields_set:
        _check_domain(ctx, body.target_url)
        task.target_url = body.target_url
    if "output_schema" in body.model_fields_set:
        task.output_schema = body.output_schema
    if task.output_format == OutputFormat.STRUCTURED and not task.output_schema:
        raise ValidationFailedError("outputSchema is required for the structured output format")
    if body.inputs is not None:
        keys = [i.key for i in body.inputs]
        if len(keys) != len(set(keys)):
            raise ValidationFailedError("Input keys must be unique")
        task.inputs.clear()
        await db.flush()
        task.inputs.extend(TaskInput(key=i.key, value=i.value, position=n) for n, i in enumerate(body.inputs))
    await db.commit()
    await db.refresh(task)
    return await get_task_out(db, ctx, task.id)


async def delete_task(db: AsyncSession, ctx: WorkspaceContext, task_id: uuid.UUID) -> list[str]:
    """Deletes the task and its history. Returns storage keys to remove."""
    ctx.require(Action.MANAGE_TASKS)
    task = await get_task(db, ctx, task_id)
    await _ensure_not_running(db, task)
    from app.db.models import ExecutionArtifact

    keys = list(
        await db.scalars(select(ExecutionArtifact.storage_key).join(Execution, Execution.id == ExecutionArtifact.execution_id).where(Execution.task_id == task.id))
    )
    await db.delete(task)
    await db.commit()
    return keys


async def execute_task(
    db: AsyncSession, redis: Redis, ctx: WorkspaceContext, task_id: uuid.UUID, *, idempotency_key: str | None, trigger: ExecutionTrigger = ExecutionTrigger.MANUAL
) -> tuple[Execution, bool]:
    ctx.require(Action.RUN_EXECUTIONS)
    task = await get_task(db, ctx, task_id)
    if idempotency_key:
        existing = await db.scalar(select(Execution).where(Execution.workspace_id == ctx.workspace_id, Execution.idempotency_key == idempotency_key))
        if existing is not None:
            if existing.task_id != task.id:
                raise ConflictError("Idempotency key was already used for a different task", code="idempotency_key_reused")
            return existing, False
    await _ensure_not_running(db, task)
    agent = await db.get(Agent, task.agent_id)
    assert agent is not None
    await executions.ensure_agent_runnable(db, agent)
    return await executions.create_execution(
        db, redis, workspace_id=ctx.workspace_id, task=task, agent=agent, user_id=ctx.user_id, trigger=trigger, idempotency_key=idempotency_key
    )


async def retry_task(db: AsyncSession, redis: Redis, ctx: WorkspaceContext, task_id: uuid.UUID, idempotency_key: str | None) -> Execution:
    ctx.require(Action.RUN_EXECUTIONS)
    task = await get_task(db, ctx, task_id)
    last = await db.get(Execution, task.last_execution_id) if task.last_execution_id else None
    if last is None or last.status not in (ExecutionStatus.FAILED, ExecutionStatus.CANCELLED):
        raise ConflictError("Only failed or cancelled tasks can be retried", code="invalid_state_transition")
    await _ensure_not_running(db, task)
    agent = await db.get(Agent, task.agent_id)
    assert agent is not None
    await executions.ensure_agent_runnable(db, agent)
    execution, _ = await executions.create_execution(
        db, redis, workspace_id=ctx.workspace_id, task=task, agent=agent, user_id=ctx.user_id, trigger=ExecutionTrigger.RETRY, retry_of=last, idempotency_key=idempotency_key
    )
    return execution


async def cancel_task(db: AsyncSession, redis: Redis, ctx: WorkspaceContext, task_id: uuid.UUID) -> TaskOut:
    task = await get_task(db, ctx, task_id)
    active = await db.scalar(select(Execution).where(Execution.task_id == task.id, Execution.status.in_(ACTIVE)).order_by(Execution.created_at.desc()))
    if active is not None:
        await executions.request_control(db, redis, ctx, active.id, "stop", "Task cancelled")
    elif task.scheduled_at is not None:
        ctx.require(Action.MANAGE_TASKS)
        task.scheduled_at = None
        task.status = TaskStatus.CANCELLED
        await db.commit()
    else:
        raise ConflictError("This task has nothing to cancel", code="invalid_state_transition")
    return await get_task_out(db, ctx, task.id)


async def schedule_task(db: AsyncSession, ctx: WorkspaceContext, task_id: uuid.UUID, when) -> TaskOut:  # noqa: ANN001
    ctx.require(Action.MANAGE_TASKS)
    task = await get_task(db, ctx, task_id)
    await _ensure_not_running(db, task)
    _future(when)
    task.scheduled_at = when
    task.status = TaskStatus.QUEUED
    await db.commit()
    return await get_task_out(db, ctx, task.id)


async def unschedule_task(db: AsyncSession, ctx: WorkspaceContext, task_id: uuid.UUID) -> TaskOut:
    ctx.require(Action.MANAGE_TASKS)
    task = await get_task(db, ctx, task_id)
    if task.scheduled_at is None:
        raise ConflictError("Task is not scheduled", code="invalid_state_transition")
    task.scheduled_at = None
    if task.status == TaskStatus.QUEUED and task.last_execution_id is None:
        task.status = TaskStatus.DRAFT
    await db.commit()
    return await get_task_out(db, ctx, task.id)


async def task_output(db: AsyncSession, ctx: WorkspaceContext, task_id: uuid.UUID) -> TaskOutput:
    task = await get_task(db, ctx, task_id)
    e = await db.scalar(
        select(Execution).where(Execution.task_id == task.id, Execution.status == ExecutionStatus.COMPLETED).order_by(Execution.completed_at.desc()).limit(1)
    )
    if e is None or not e.output:
        raise NotFoundError("This task has no completed output yet", code="no_output")
    return TaskOutput(execution_id=e.id, format=OutputFormat(e.output.get("format", task.output_format)), content=e.output.get("content"), data=e.output.get("data"), completed_at=e.completed_at)


async def task_executions(db: AsyncSession, ctx: WorkspaceContext, task_id: uuid.UUID, page: PageParams) -> Page[ExecutionOut]:
    task = await get_task(db, ctx, task_id)
    from app.schemas.executions import ExecutionListQuery

    return await executions.list_executions(db, ctx, ExecutionListQuery(task_id=task.id), page)


async def list_tasks(db: AsyncSession, ctx: WorkspaceContext, q: TaskListQuery, page: PageParams) -> Page[TaskOut]:
    stmt = select(Task).where(Task.workspace_id == ctx.workspace_id)
    if q.status:
        stmt = stmt.where(Task.status == q.status)
    if q.agent_id:
        stmt = stmt.where(Task.agent_id == q.agent_id)
    if q.priority:
        stmt = stmt.where(Task.priority == q.priority)
    if q.created_from:
        stmt = stmt.where(Task.created_at >= q.created_from)
    if q.created_to:
        stmt = stmt.where(Task.created_at <= q.created_to)
    if q.search:
        like = f"%{q.search.strip().lower()}%"
        stmt = stmt.where(or_(func.lower(Task.name).like(like), func.lower(func.coalesce(Task.target_url, "")).like(like)))
    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    key = q.sort.lstrip("-")
    column = {"created_at": Task.created_at, "name": func.lower(Task.name), "priority": PRIORITY_ORDER, "status": Task.status}[key]
    order = column.desc() if q.sort.startswith("-") else column.asc()
    tasks = list(await db.scalars(stmt.order_by(order, Task.id).offset(page.offset).limit(page.page_size)))
    lasts = await _last_executions(db, tasks)
    return Page(items=[to_out(t, lasts.get(t.last_execution_id)) for t in tasks], total=total, page=page.page, page_size=page.page_size)
