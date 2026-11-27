from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Response, status

from app.api.deps import DB, Ctx, RedisDep
from app.schemas.common import Page, PageParams
from app.schemas.workflows import (
    WorkflowCreate,
    WorkflowExecutionOut,
    WorkflowListQuery,
    WorkflowOut,
    WorkflowRunRequest,
    WorkflowUpdate,
)
from app.services.workflows import service

router = APIRouter(prefix="/workflows", tags=["workflows"])

IdempotencyKey = Annotated[str | None, Header(alias="Idempotency-Key", max_length=128, pattern=r"^[A-Za-z0-9_\-:.]{8,128}$")]


@router.get("", response_model=Page[WorkflowOut])
async def list_workflows(ctx: Ctx, db: DB, q: Annotated[WorkflowListQuery, Depends()], page: Annotated[PageParams, Depends()]) -> Page[WorkflowOut]:
    return await service.list_workflows(db, ctx, q, page)


@router.post("", response_model=WorkflowOut, status_code=status.HTTP_201_CREATED)
async def create_workflow(body: WorkflowCreate, ctx: Ctx, db: DB) -> WorkflowOut:
    return await service.create_workflow(db, ctx, body)


# Run routes are declared before /{workflow_id} so "runs" isn't parsed as an id.


@router.get("/runs/{run_id}", response_model=WorkflowExecutionOut)
async def get_run(run_id: uuid.UUID, ctx: Ctx, db: DB) -> WorkflowExecutionOut:
    return await service.get_run_out(db, ctx, run_id)


@router.post("/runs/{run_id}/cancel", response_model=WorkflowExecutionOut, status_code=status.HTTP_202_ACCEPTED)
async def cancel_run(run_id: uuid.UUID, ctx: Ctx, db: DB, redis: RedisDep) -> WorkflowExecutionOut:
    return await service.cancel_run(db, redis, ctx, run_id)


@router.get("/{workflow_id}", response_model=WorkflowOut)
async def get_workflow(workflow_id: uuid.UUID, ctx: Ctx, db: DB) -> WorkflowOut:
    return await service.get_workflow_out(db, ctx, workflow_id)


@router.patch("/{workflow_id}", response_model=WorkflowOut)
async def update_workflow(workflow_id: uuid.UUID, body: WorkflowUpdate, ctx: Ctx, db: DB) -> WorkflowOut:
    """Nodes and edges are replaced together. Refused while a run is active."""
    return await service.update_workflow(db, ctx, workflow_id, body)


@router.delete("/{workflow_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_workflow(workflow_id: uuid.UUID, ctx: Ctx, db: DB) -> None:
    """Archives the workflow; past runs remain in history."""
    await service.archive_workflow(db, ctx, workflow_id)


@router.post("/{workflow_id}/duplicate", response_model=WorkflowOut, status_code=status.HTTP_201_CREATED)
async def duplicate_workflow(workflow_id: uuid.UUID, ctx: Ctx, db: DB) -> WorkflowOut:
    return await service.duplicate_workflow(db, ctx, workflow_id)


@router.post("/{workflow_id}/run", response_model=WorkflowExecutionOut, status_code=status.HTTP_202_ACCEPTED)
async def run_workflow(
    workflow_id: uuid.UUID, body: WorkflowRunRequest, ctx: Ctx, db: DB, redis: RedisDep, response: Response, idempotency_key: IdempotencyKey = None
) -> WorkflowExecutionOut:
    """Queue a run. Repeating the request with the same `Idempotency-Key` returns the original run."""
    run, created = await service.run_workflow(db, redis, ctx, workflow_id, body.input, idempotency_key)
    if not created:
        response.status_code = status.HTTP_200_OK
    return run


@router.get("/{workflow_id}/runs", response_model=Page[WorkflowExecutionOut])
async def list_runs(workflow_id: uuid.UUID, ctx: Ctx, db: DB, page: Annotated[PageParams, Depends()]) -> Page[WorkflowExecutionOut]:
    return await service.list_runs(db, ctx, workflow_id, page)
