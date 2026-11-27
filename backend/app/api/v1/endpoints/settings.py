from __future__ import annotations

from fastapi import APIRouter

from app.api.deps import DB, Ctx
from app.schemas.settings import WorkspaceSettingsOut, WorkspaceSettingsPatch
from app.services.settings import service

router = APIRouter(prefix="/settings", tags=["settings"])


@router.get("", response_model=WorkspaceSettingsOut)
async def get_settings(ctx: Ctx) -> WorkspaceSettingsOut:
    """Effective settings for the current workspace (defaults merged, limits capped by the platform)."""
    return service.get(ctx)


@router.patch("", response_model=WorkspaceSettingsOut)
async def update_settings(body: WorkspaceSettingsPatch, ctx: Ctx, db: DB) -> WorkspaceSettingsOut:
    """Deep-merge update. Admins and owners only."""
    return await service.update(db, ctx, body)
