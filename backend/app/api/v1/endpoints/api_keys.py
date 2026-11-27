"""BYOK LLM credentials. Secrets are write-only: responses only carry `maskedKey`."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Query, status

from app.api.deps import DB, Ctx
from app.schemas.llm import CredentialCreate, CredentialOut, CredentialTestResult, CredentialUpdate
from app.services.llm import credentials as service

router = APIRouter(prefix="/api-keys", tags=["api_keys"])


@router.get("", response_model=list[CredentialOut])
async def list_keys(ctx: Ctx, db: DB, provider: str | None = Query(None)) -> list[CredentialOut]:
    return await service.list_credentials(db, ctx, provider)


@router.post("", response_model=CredentialOut, status_code=status.HTTP_201_CREATED)
async def create_key(body: CredentialCreate, ctx: Ctx, db: DB) -> CredentialOut:
    return await service.create_credential(db, ctx, body)


@router.patch("/{credential_id}", response_model=CredentialOut)
async def update_key(credential_id: uuid.UUID, body: CredentialUpdate, ctx: Ctx, db: DB) -> CredentialOut:
    return await service.update_credential(db, ctx, credential_id, body)


@router.delete("/{credential_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_key(credential_id: uuid.UUID, ctx: Ctx, db: DB) -> None:
    await service.delete_credential(db, ctx, credential_id)


@router.post("/{credential_id}/test", response_model=CredentialTestResult)
async def test_key(credential_id: uuid.UUID, ctx: Ctx, db: DB, model: str | None = Query(None, max_length=120)) -> CredentialTestResult:
    return await service.test_credential(db, ctx, credential_id, model)
