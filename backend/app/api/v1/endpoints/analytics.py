from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Query

from app.api.deps import DB, Ctx
from app.schemas.analytics import ActivityItem, OverviewOut, SummaryOut
from app.services.analytics import service

router = APIRouter(prefix="/analytics", tags=["analytics"])


@router.get("/overview", response_model=OverviewOut)
async def overview(ctx: Ctx, db: DB) -> OverviewOut:
    return await service.overview(db, ctx)


@router.get("/summary", response_model=SummaryOut)
async def summary(
    ctx: Ctx,
    db: DB,
    range_: str | None = Query("30d", alias="range", description="7d | 14d | 30d | 90d (ignored when from/to are given)"),
    start: datetime | None = Query(None, alias="from"),
    end: datetime | None = Query(None, alias="to"),
) -> SummaryOut:
    """Totals, a zero-filled daily series (UTC days), provider/model usage and per-agent performance."""
    return await service.summary(db, ctx, range_, start, end)


@router.get("/activity", response_model=list[ActivityItem])
async def activity(ctx: Ctx, db: DB, limit: int = Query(20, ge=1, le=200)) -> list[ActivityItem]:
    """Recent execution lifecycle events in the workspace, newest first."""
    return await service.activity(db, ctx, limit)
