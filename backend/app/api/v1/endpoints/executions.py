from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status

from app.api.deps import DB, Ctx, RedisDep
from app.schemas.common import Page, PageParams
from app.schemas.executions import (
    ArtifactOut,
    ControlAccepted,
    ControlRequest,
    ExecutionDetail,
    ExecutionEventOut,
    ExecutionListQuery,
    ExecutionLogOut,
    ExecutionOut,
)
from app.services.executions import service

router = APIRouter(prefix="/executions", tags=["executions"])


@router.get("", response_model=Page[ExecutionOut])
async def list_executions(ctx: Ctx, db: DB, q: Annotated[ExecutionListQuery, Depends()], page: Annotated[PageParams, Depends()]) -> Page[ExecutionOut]:
    return await service.list_executions(db, ctx, q, page)


@router.get("/{execution_id}", response_model=ExecutionDetail)
async def get_execution(execution_id: uuid.UUID, ctx: Ctx, db: DB) -> ExecutionDetail:
    return await service.get_detail(db, ctx, execution_id)


@router.get("/{execution_id}/events", response_model=list[ExecutionEventOut])
async def list_events(
    execution_id: uuid.UUID, ctx: Ctx, db: DB, after_seq: int = Query(0, alias="afterSeq", ge=0), limit: int = Query(500, ge=1, le=2000)
) -> list[ExecutionEventOut]:
    """Persisted event stream (also used to catch up after a WebSocket reconnect)."""
    return await service.list_events(db, ctx, execution_id, after_seq, limit)


@router.get("/{execution_id}/logs", response_model=list[ExecutionLogOut])
async def list_logs(
    execution_id: uuid.UUID, ctx: Ctx, db: DB, after_id: int = Query(0, alias="afterId", ge=0), limit: int = Query(500, ge=1, le=2000)
) -> list[ExecutionLogOut]:
    return await service.list_logs(db, ctx, execution_id, after_id, limit)


@router.get("/{execution_id}/artifacts", response_model=list[ArtifactOut])
async def list_artifacts(execution_id: uuid.UUID, ctx: Ctx, db: DB) -> list[ArtifactOut]:
    return await service.list_artifacts(db, ctx, execution_id)


@router.post("/{execution_id}/control", response_model=ControlAccepted, status_code=status.HTTP_202_ACCEPTED)
async def control(execution_id: uuid.UUID, body: ControlRequest, ctx: Ctx, db: DB, redis: RedisDep) -> ControlAccepted:
    """pause · resume · stop · approve · reject · takeover · release.

    Invalid transitions return 409. Accepted requests are applied by the worker
    at its next safe point; watch the event stream for the resulting status."""
    return await service.request_control(db, redis, ctx, execution_id, body.action, body.reason)
