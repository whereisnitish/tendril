from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Response, status

from app.api.deps import DB, Ctx, RedisDep
from app.schemas.common import Page, PageParams
from app.schemas.executions import ExecutionOut
from app.schemas.tasks import ScheduleRequest, TaskCreate, TaskListQuery, TaskOut, TaskOutput, TaskUpdate
from app.services.executions.service import _out as execution_out
from app.services.storage import get_storage
from app.services.tasks import service

router = APIRouter(prefix="/tasks", tags=["tasks"])

IdempotencyKey = Annotated[str | None, Header(alias="Idempotency-Key", max_length=128, pattern=r"^[A-Za-z0-9_\-:.]{8,128}$")]


@router.get("", response_model=Page[TaskOut])
async def list_tasks(ctx: Ctx, db: DB, q: Annotated[TaskListQuery, Depends()], page: Annotated[PageParams, Depends()]) -> Page[TaskOut]:
    return await service.list_tasks(db, ctx, q, page)


@router.post("", response_model=TaskOut, status_code=status.HTTP_201_CREATED)
async def create_task(body: TaskCreate, ctx: Ctx, db: DB, redis: RedisDep, response: Response, idempotency_key: IdempotencyKey = None) -> TaskOut:
    """Create a task. With `runImmediately`, an execution is queued too.
    Send `Idempotency-Key` to make retries of this request safe."""
    task, created = await service.create_task(db, redis, ctx, body, idempotency_key)
    if not created:
        response.status_code = status.HTTP_200_OK
    return task


@router.get("/{task_id}", response_model=TaskOut)
async def get_task(task_id: uuid.UUID, ctx: Ctx, db: DB) -> TaskOut:
    return await service.get_task_out(db, ctx, task_id)


@router.patch("/{task_id}", response_model=TaskOut)
async def update_task(task_id: uuid.UUID, body: TaskUpdate, ctx: Ctx, db: DB) -> TaskOut:
    return await service.update_task(db, ctx, task_id, body)


@router.delete("/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_task(task_id: uuid.UUID, ctx: Ctx, db: DB) -> None:
    keys = await service.delete_task(db, ctx, task_id)
    storage = get_storage()
    for key in keys:
        await storage.delete(key)


@router.post("/{task_id}/execute", response_model=ExecutionOut, status_code=status.HTTP_202_ACCEPTED)
async def execute_task(task_id: uuid.UUID, ctx: Ctx, db: DB, redis: RedisDep, response: Response, idempotency_key: IdempotencyKey = None) -> ExecutionOut:
    """Queue a new execution. Repeating a request with the same `Idempotency-Key`
    returns the original execution instead of starting another one."""
    execution, created = await service.execute_task(db, redis, ctx, task_id, idempotency_key=idempotency_key)
    if not created:
        response.status_code = status.HTTP_200_OK
    return execution_out(execution)


@router.post("/{task_id}/cancel", response_model=TaskOut, status_code=status.HTTP_202_ACCEPTED)
async def cancel_task(task_id: uuid.UUID, ctx: Ctx, db: DB, redis: RedisDep) -> TaskOut:
    return await service.cancel_task(db, redis, ctx, task_id)


@router.post("/{task_id}/retry", response_model=ExecutionOut, status_code=status.HTTP_202_ACCEPTED)
async def retry_task(task_id: uuid.UUID, ctx: Ctx, db: DB, redis: RedisDep, idempotency_key: IdempotencyKey = None) -> ExecutionOut:
    """Create a new execution linked to the failed one (history is never overwritten)."""
    return execution_out(await service.retry_task(db, redis, ctx, task_id, idempotency_key))


@router.post("/{task_id}/schedule", response_model=TaskOut)
async def schedule_task(task_id: uuid.UUID, body: ScheduleRequest, ctx: Ctx, db: DB) -> TaskOut:
    return await service.schedule_task(db, ctx, task_id, body.scheduled_at)


@router.delete("/{task_id}/schedule", response_model=TaskOut)
async def unschedule_task(task_id: uuid.UUID, ctx: Ctx, db: DB) -> TaskOut:
    return await service.unschedule_task(db, ctx, task_id)


@router.get("/{task_id}/output", response_model=TaskOutput)
async def task_output(task_id: uuid.UUID, ctx: Ctx, db: DB) -> TaskOutput:
    return await service.task_output(db, ctx, task_id)


@router.get("/{task_id}/executions", response_model=Page[ExecutionOut])
async def task_executions(task_id: uuid.UUID, ctx: Ctx, db: DB, page: Annotated[PageParams, Depends()]) -> Page[ExecutionOut]:
    return await service.task_executions(db, ctx, task_id, page)
