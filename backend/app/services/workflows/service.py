"""Workflow definitions and runs, scoped to the caller's workspace."""

from __future__ import annotations

import uuid
from typing import Any

from redis.asyncio import Redis
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError, InvalidStateTransitionError, NotFoundError, ValidationFailedError
from app.core.permissions import Action
from app.core.security import now_utc
from app.db.enums import ExecutionStatus, WorkflowExecutionStatus, WorkflowStatus
from app.db.models import Agent, Execution, Workflow, WorkflowEdge, WorkflowExecution, WorkflowNode
from app.schemas.common import Page, PageParams
from app.schemas.workflows import (
    EdgeIn,
    EdgeOut,
    NodeIn,
    NodeOut,
    WorkflowConfig,
    WorkflowCreate,
    WorkflowExecutionOut,
    WorkflowListQuery,
    WorkflowOut,
    WorkflowRunSummary,
    WorkflowUpdate,
)
from app.services.agents.service import get_agent
from app.services.context import WorkspaceContext
from app.services.executions.service import _out as execution_out
from app.services.executions.service import ensure_agent_runnable, request_control
from app.services.workflows.events import publish_workflow_event
from app.websocket.events import EventType
from app.workers.dispatch import enqueue_workflow

ACTIVE_RUN = (WorkflowExecutionStatus.QUEUED, WorkflowExecutionStatus.RUNNING)
ACTIVE_EXECUTION = (ExecutionStatus.QUEUED, ExecutionStatus.RUNNING, ExecutionStatus.PAUSED, ExecutionStatus.WAITING_FOR_APPROVAL)


# ------------------------------------------------------------------ helpers


def _to_out(wf: Workflow, run_count: int = 0, last: WorkflowExecution | None = None) -> WorkflowOut:
    by_id = {n.id: n.key for n in wf.nodes}
    return WorkflowOut(
        id=wf.id,
        name=wf.name,
        description=wf.description,
        status=wf.status,
        config=WorkflowConfig.model_validate(wf.config or {}),
        input_schema=wf.input_schema,
        nodes=[NodeOut.model_validate(n) for n in wf.nodes],
        edges=[EdgeOut(source=by_id[e.source_node_id], target=by_id[e.target_node_id], kind=e.kind, condition=e.condition) for e in wf.edges],
        run_count=run_count,
        last_run=WorkflowRunSummary.model_validate(last) if last else None,
        created_by_id=wf.created_by_id,
        created_at=wf.created_at,
        updated_at=wf.updated_at,
    )


async def _run_stats(db: AsyncSession, ids: list[uuid.UUID]) -> tuple[dict[uuid.UUID, int], dict[uuid.UUID, WorkflowExecution]]:
    if not ids:
        return {}, {}
    counts = dict(
        (await db.execute(select(WorkflowExecution.workflow_id, func.count()).where(WorkflowExecution.workflow_id.in_(ids)).group_by(WorkflowExecution.workflow_id))).all()
    )
    latest = (
        await db.scalars(
            select(WorkflowExecution)
            .where(WorkflowExecution.workflow_id.in_(ids))
            .distinct(WorkflowExecution.workflow_id)
            .order_by(WorkflowExecution.workflow_id, WorkflowExecution.created_at.desc())
        )
    ).all()
    return counts, {r.workflow_id: r for r in latest}


async def _validate_agents(db: AsyncSession, ctx: WorkspaceContext, nodes: list[NodeIn]) -> None:
    for agent_id in {n.agent_id for n in nodes}:
        await get_agent(db, ctx, agent_id, include_archived=False)  # 404 for other workspaces


async def _build_graph(db: AsyncSession, wf: Workflow, nodes: list[NodeIn], edges: list[EdgeIn]) -> None:
    """Insert nodes, flush, then edges (edges reference node ids; there is no ORM
    relationship between them, so the order is made explicit)."""
    rows = [
        WorkflowNode(
            key=n.key,
            name=n.name,
            agent_id=n.agent_id,
            instructions=n.instructions,
            target_url=n.target_url,
            input_mapping=n.input_mapping,
            output_format=n.output_format,
            output_schema=n.output_schema,
            timeout_seconds=n.timeout_seconds,
            position=i,
        )
        for i, n in enumerate(nodes)
    ]
    wf.nodes.extend(rows)
    await db.flush()
    by_key = {r.key: r for r in rows}
    wf.edges.extend(
        WorkflowEdge(
            source_node_id=by_key[e.source].id,
            target_node_id=by_key[e.target].id,
            kind=e.kind,
            condition=e.condition.model_dump(mode="json") if e.condition else None,
        )
        for e in edges
    )
    await db.flush()


async def get_workflow(db: AsyncSession, ctx: WorkspaceContext, workflow_id: uuid.UUID) -> Workflow:
    wf = await db.scalar(select(Workflow).where(Workflow.id == workflow_id, Workflow.workspace_id == ctx.workspace_id))
    if wf is None:
        raise NotFoundError("Workflow not found")
    return wf


async def get_workflow_out(db: AsyncSession, ctx: WorkspaceContext, workflow_id: uuid.UUID) -> WorkflowOut:
    wf = await get_workflow(db, ctx, workflow_id)
    counts, latest = await _run_stats(db, [wf.id])
    return _to_out(wf, counts.get(wf.id, 0), latest.get(wf.id))


async def _has_active_run(db: AsyncSession, workflow_id: uuid.UUID) -> bool:
    return bool(await db.scalar(select(func.count()).select_from(WorkflowExecution).where(WorkflowExecution.workflow_id == workflow_id, WorkflowExecution.status.in_(ACTIVE_RUN))))


# ---------------------------------------------------------------------- CRUD


async def create_workflow(db: AsyncSession, ctx: WorkspaceContext, body: WorkflowCreate) -> WorkflowOut:
    ctx.require(Action.MANAGE_WORKFLOWS)
    await _validate_agents(db, ctx, body.nodes)
    wf = Workflow(
        workspace_id=ctx.workspace_id,
        created_by_id=ctx.user_id,
        name=body.name.strip(),
        description=body.description,
        status=WorkflowStatus.ACTIVE,
        config=body.config.model_dump(mode="json", by_alias=True),
        input_schema=body.input_schema,
        nodes=[],
        edges=[],
    )
    db.add(wf)
    await db.flush()
    await _build_graph(db, wf, body.nodes, body.edges)
    await db.commit()
    await db.refresh(wf)
    return _to_out(wf)


async def update_workflow(db: AsyncSession, ctx: WorkspaceContext, workflow_id: uuid.UUID, body: WorkflowUpdate) -> WorkflowOut:
    ctx.require(Action.MANAGE_WORKFLOWS)
    wf = await get_workflow(db, ctx, workflow_id)
    if wf.status == WorkflowStatus.ARCHIVED:
        raise ConflictError("This workflow has been deleted", code="workflow_archived")
    if await _has_active_run(db, wf.id):
        raise ConflictError("This workflow has an active run", code="workflow_running")
    if body.name is not None:
        wf.name = body.name.strip()
    if body.description is not None:
        wf.description = body.description
    if body.config is not None:
        wf.config = body.config.model_dump(mode="json", by_alias=True)
    if "input_schema" in body.model_fields_set:
        wf.input_schema = body.input_schema
    if body.nodes is not None and body.edges is not None:
        await _validate_agents(db, ctx, body.nodes)
        # Replace the whole graph in one transaction. Past executions keep their
        # rows; their workflow_node_id becomes NULL (FK SET NULL).
        wf.edges.clear()
        await db.flush()
        wf.nodes.clear()
        await db.flush()
        await _build_graph(db, wf, body.nodes, body.edges)
    await db.commit()
    await db.refresh(wf)
    return await get_workflow_out(db, ctx, wf.id)


async def duplicate_workflow(db: AsyncSession, ctx: WorkspaceContext, workflow_id: uuid.UUID) -> WorkflowOut:
    ctx.require(Action.MANAGE_WORKFLOWS)
    src = await get_workflow(db, ctx, workflow_id)
    by_id = {n.id: n.key for n in src.nodes}
    nodes = [
        NodeIn(
            key=n.key, name=n.name, agent_id=n.agent_id, instructions=n.instructions, target_url=n.target_url, input_mapping=n.input_mapping,
            output_format=n.output_format, output_schema=n.output_schema, timeout_seconds=n.timeout_seconds,
        )
        for n in src.nodes
    ]
    edges = [EdgeIn.model_validate({"source": by_id[e.source_node_id], "target": by_id[e.target_node_id], "kind": e.kind, "condition": e.condition}) for e in src.edges]
    copy = Workflow(
        workspace_id=ctx.workspace_id, created_by_id=ctx.user_id, name=f"{src.name} (copy)"[:120], description=src.description,
        status=WorkflowStatus.DRAFT, config=dict(src.config or {}), input_schema=src.input_schema, nodes=[], edges=[],
    )
    db.add(copy)
    await db.flush()
    await _build_graph(db, copy, nodes, edges)
    await db.commit()
    await db.refresh(copy)
    return _to_out(copy)


async def archive_workflow(db: AsyncSession, ctx: WorkspaceContext, workflow_id: uuid.UUID) -> None:
    """Soft delete; runs and their executions stay in history."""
    ctx.require(Action.MANAGE_WORKFLOWS)
    wf = await get_workflow(db, ctx, workflow_id)
    if await _has_active_run(db, wf.id):
        raise ConflictError("Cancel the active run before deleting this workflow", code="workflow_running")
    wf.status = WorkflowStatus.ARCHIVED
    await db.commit()


async def list_workflows(db: AsyncSession, ctx: WorkspaceContext, q: WorkflowListQuery, page: PageParams) -> Page[WorkflowOut]:
    stmt = select(Workflow).where(Workflow.workspace_id == ctx.workspace_id)
    if not q.include_archived:
        stmt = stmt.where(Workflow.status != WorkflowStatus.ARCHIVED)
    if q.search:
        like = f"%{q.search.strip().lower()}%"
        stmt = stmt.where(or_(func.lower(Workflow.name).like(like), func.lower(Workflow.description).like(like)))
    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = list(await db.scalars(stmt.order_by(Workflow.created_at.desc(), Workflow.id).offset(page.offset).limit(page.page_size)))
    counts, latest = await _run_stats(db, [w.id for w in rows])
    return Page(items=[_to_out(w, counts.get(w.id, 0), latest.get(w.id)) for w in rows], total=total, page=page.page, page_size=page.page_size)


# ---------------------------------------------------------------------- runs


def _run_out(run: WorkflowExecution, executions: list[Execution] | None = None) -> WorkflowExecutionOut:
    out = WorkflowExecutionOut.model_validate(run)
    if executions:
        out.executions = [execution_out(e) for e in executions]
    return out


async def run_workflow(db: AsyncSession, redis: Redis, ctx: WorkspaceContext, workflow_id: uuid.UUID, run_input: dict[str, Any], idempotency_key: str | None) -> tuple[WorkflowExecutionOut, bool]:
    ctx.require(Action.RUN_EXECUTIONS)
    wf = await get_workflow(db, ctx, workflow_id)
    if idempotency_key:
        existing = await db.scalar(select(WorkflowExecution).where(WorkflowExecution.workspace_id == ctx.workspace_id, WorkflowExecution.idempotency_key == idempotency_key))
        if existing is not None:
            if existing.workflow_id != wf.id:
                raise ConflictError("Idempotency key was already used for a different workflow", code="idempotency_key_reused")
            return _run_out(existing), False
    if wf.status == WorkflowStatus.ARCHIVED:
        raise ConflictError("This workflow has been deleted", code="workflow_archived")
    if not wf.nodes:
        raise ValidationFailedError("This workflow has no nodes", code="workflow_empty")
    if wf.input_schema:
        from jsonschema import Draft202012Validator

        errors = sorted(Draft202012Validator(wf.input_schema).iter_errors(run_input), key=lambda e: list(e.path))
        if errors:
            details = [{"path": "/".join(map(str, e.path)) or "(root)", "message": e.message} for e in errors[:10]]
            raise ValidationFailedError("Workflow input does not match its input schema", code="invalid_workflow_input", details=details)
    for agent_id in {n.agent_id for n in wf.nodes}:
        agent = await db.get(Agent, agent_id)
        if agent is None or agent.workspace_id != ctx.workspace_id:
            raise ValidationFailedError("A workflow node references a missing agent", code="agent_missing")
        await ensure_agent_runnable(db, agent)
    run = WorkflowExecution(
        workspace_id=ctx.workspace_id,
        workflow_id=wf.id,
        created_by_id=ctx.user_id,
        status=WorkflowExecutionStatus.QUEUED,
        input=run_input,
        node_results={},
        path=[],
        idempotency_key=idempotency_key,
    )
    db.add(run)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise ConflictError("Duplicate request (idempotency key in use)", code="idempotency_conflict") from exc
    if wf.status == WorkflowStatus.DRAFT:
        wf.status = WorkflowStatus.ACTIVE
    await db.commit()
    run.celery_task_id = enqueue_workflow(run.id)
    await db.commit()
    await db.refresh(run)
    return _run_out(run), True


async def get_run(db: AsyncSession, ctx: WorkspaceContext, run_id: uuid.UUID) -> WorkflowExecution:
    # populate_existing: control requests may have rolled the session back (expiring objects).
    run = await db.scalar(
        select(WorkflowExecution)
        .where(WorkflowExecution.id == run_id, WorkflowExecution.workspace_id == ctx.workspace_id)
        .execution_options(populate_existing=True)
    )
    if run is None:
        raise NotFoundError("Workflow run not found")
    return run


async def get_run_out(db: AsyncSession, ctx: WorkspaceContext, run_id: uuid.UUID) -> WorkflowExecutionOut:
    run = await get_run(db, ctx, run_id)
    executions = list(await db.scalars(select(Execution).where(Execution.workflow_execution_id == run.id).order_by(Execution.created_at)))
    return _run_out(run, executions)


async def list_runs(db: AsyncSession, ctx: WorkspaceContext, workflow_id: uuid.UUID, page: PageParams) -> Page[WorkflowExecutionOut]:
    wf = await get_workflow(db, ctx, workflow_id)
    stmt = select(WorkflowExecution).where(WorkflowExecution.workflow_id == wf.id)
    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = await db.scalars(stmt.order_by(WorkflowExecution.created_at.desc()).offset(page.offset).limit(page.page_size))
    return Page(items=[_run_out(r) for r in rows], total=total, page=page.page, page_size=page.page_size)


async def cancel_run(db: AsyncSession, redis: Redis, ctx: WorkspaceContext, run_id: uuid.UUID) -> WorkflowExecutionOut:
    """Marks the run cancelled (the orchestrator stops before the next node) and
    asks the active node's execution to stop."""
    ctx.require(Action.CONTROL_EXECUTIONS)
    run = await get_run(db, ctx, run_id)
    if run.status not in ACTIVE_RUN:
        raise InvalidStateTransitionError(f"Can't cancel a workflow run that is {run.status.value}", details={"status": run.status.value})
    # Plain values: a control request below may roll the session back and expire ORM objects.
    run_id_value, workflow_id = run.id, run.workflow_id
    run.status = WorkflowExecutionStatus.CANCELLED
    run.completed_at = now_utc()
    run.error_message = "Cancelled by user"
    await db.commit()
    active = list(await db.scalars(select(Execution.id).where(Execution.workflow_execution_id == run_id_value, Execution.status.in_(ACTIVE_EXECUTION))))
    for execution_id in active:
        try:
            await request_control(db, redis, ctx, execution_id, "stop", "Workflow cancelled")
        except InvalidStateTransitionError:
            pass
    await publish_workflow_event(redis, ctx.workspace_id, run_id_value, EventType.WORKFLOW_CANCELLED, {"workflowId": str(workflow_id), "by": str(ctx.user_id)})
    return await get_run_out(db, ctx, run_id_value)

