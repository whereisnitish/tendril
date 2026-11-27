from __future__ import annotations

from fastapi import APIRouter

from app.api.deps import DB, Ctx, CurrentUser
from app.schemas.llm import IntegrationOut, ProviderOut
from app.services.llm import credentials as service

router = APIRouter(prefix="/integrations", tags=["integrations"])


@router.get("/providers", response_model=list[ProviderOut])
async def list_providers(_: CurrentUser, db: DB) -> list[ProviderOut]:
    """Supported LLM providers and their models."""
    return await service.list_providers(db)


@router.get("", response_model=list[IntegrationOut])
async def list_integrations(ctx: Ctx, db: DB) -> list[IntegrationOut]:
    """Connection status of each provider for the current workspace."""
    return await service.list_integrations(db, ctx)
