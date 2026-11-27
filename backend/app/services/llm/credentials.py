"""BYOK credential management. Secrets are encrypted at rest and never returned."""

from __future__ import annotations

import time
import uuid

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.encryption import encrypt_secret, mask_secret
from app.core.exceptions import ConflictError, NotFoundError, ProviderError, ValidationFailedError
from app.core.net_safety import check_url_syntax
from app.core.permissions import Action
from app.core.security import now_utc
from app.db.enums import CredentialStatus
from app.db.models import Agent, LLMCredential, LLMProvider
from app.schemas.llm import (
    CredentialCreate,
    CredentialOut,
    CredentialTestResult,
    CredentialUpdate,
    IntegrationOut,
    ModelInfo,
    ProviderOut,
)
from app.services.context import WorkspaceContext
from app.services.llm.client import get_llm_client
from app.services.llm.resolver import resolve_for_credential


async def list_providers(db: AsyncSession) -> list[ProviderOut]:
    rows = await db.scalars(select(LLMProvider).where(LLMProvider.is_enabled.is_(True)).order_by(LLMProvider.name))
    return [provider_out(p) for p in rows]


def provider_out(p: LLMProvider) -> ProviderOut:
    return ProviderOut(
        id=p.id, name=p.name, description=p.description, requires_api_key=p.requires_api_key, supports_base_url=p.supports_base_url,
        default_base_url=p.default_base_url, key_prefix=p.key_prefix, models=[ModelInfo.model_validate(m) for m in p.models],
    )


async def get_provider(db: AsyncSession, provider_id: str) -> LLMProvider:
    provider = await db.get(LLMProvider, provider_id)
    if provider is None or not provider.is_enabled:
        raise ValidationFailedError(f"Unknown provider '{provider_id}'", code="unknown_provider")
    return provider


def _validate_base_url(url: str | None) -> str | None:
    if not url:
        return None
    return check_url_syntax(url.rstrip("/"), allow_private=get_settings().ollama_allow_private_networks)


async def _agent_counts(db: AsyncSession, workspace_id: uuid.UUID) -> dict[uuid.UUID, int]:
    rows = await db.execute(
        select(Agent.credential_id, func.count()).where(Agent.workspace_id == workspace_id, Agent.credential_id.is_not(None)).group_by(Agent.credential_id)
    )
    return {cid: n for cid, n in rows.all()}


def _out(c: LLMCredential, agent_count: int = 0) -> CredentialOut:
    out = CredentialOut.model_validate(c)
    out.agent_count = agent_count
    return out


async def list_credentials(db: AsyncSession, ctx: WorkspaceContext, provider: str | None = None) -> list[CredentialOut]:
    ctx.require(Action.VIEW_CREDENTIALS)
    stmt = select(LLMCredential).where(LLMCredential.workspace_id == ctx.workspace_id).order_by(LLMCredential.created_at.desc())
    if provider:
        stmt = stmt.where(LLMCredential.provider_id == provider)
    counts = await _agent_counts(db, ctx.workspace_id)
    return [_out(c, counts.get(c.id, 0)) for c in await db.scalars(stmt)]


async def get_credential(db: AsyncSession, ctx: WorkspaceContext, credential_id: uuid.UUID) -> LLMCredential:
    cred = await db.scalar(select(LLMCredential).where(LLMCredential.id == credential_id, LLMCredential.workspace_id == ctx.workspace_id))
    if cred is None:
        raise NotFoundError("Credential not found")
    return cred


async def _clear_other_defaults(db: AsyncSession, workspace_id: uuid.UUID, provider_id: str, keep: uuid.UUID) -> None:
    await db.execute(
        update(LLMCredential)
        .where(LLMCredential.workspace_id == workspace_id, LLMCredential.provider_id == provider_id, LLMCredential.id != keep)
        .values(is_default=False)
    )


async def create_credential(db: AsyncSession, ctx: WorkspaceContext, body: CredentialCreate) -> CredentialOut:
    ctx.require(Action.MANAGE_CREDENTIALS)
    provider = await get_provider(db, body.provider)
    if provider.requires_api_key and not body.api_key:
        raise ValidationFailedError(f"{provider.name} requires an API key", code="api_key_required")
    if body.base_url and not provider.supports_base_url:
        raise ValidationFailedError(f"{provider.name} doesn't support a custom base URL")
    base_url = _validate_base_url(body.base_url or (provider.default_base_url if provider.supports_base_url else None))
    exists = await db.scalar(select(func.count()).select_from(LLMCredential).where(LLMCredential.workspace_id == ctx.workspace_id, LLMCredential.name == body.name))
    if exists:
        raise ConflictError("A credential with this name already exists", code="credential_name_taken")

    secret = body.api_key.strip() if body.api_key else None
    cred = LLMCredential(
        workspace_id=ctx.workspace_id,
        provider_id=provider.id,
        name=body.name.strip(),
        encrypted_secret=encrypt_secret(secret) if secret else None,
        masked_key=mask_secret(secret, provider.key_prefix) if secret else (base_url or "local"),
        base_url=base_url,
        default_model=body.default_model,
        is_default=body.is_default,
        created_by_id=ctx.user_id,
    )
    db.add(cred)
    await db.flush()
    if cred.is_default:
        await _clear_other_defaults(db, ctx.workspace_id, provider.id, cred.id)
    await db.commit()
    if body.test_connection:
        await test_credential(db, ctx, cred.id)
        await db.refresh(cred)
    return _out(cred)


async def update_credential(db: AsyncSession, ctx: WorkspaceContext, credential_id: uuid.UUID, body: CredentialUpdate) -> CredentialOut:
    ctx.require(Action.MANAGE_CREDENTIALS)
    cred = await get_credential(db, ctx, credential_id)
    provider = await get_provider(db, cred.provider_id)
    if body.name and body.name != cred.name:
        taken = await db.scalar(select(func.count()).select_from(LLMCredential).where(LLMCredential.workspace_id == ctx.workspace_id, LLMCredential.name == body.name))
        if taken:
            raise ConflictError("A credential with this name already exists", code="credential_name_taken")
        cred.name = body.name.strip()
    if body.api_key:
        if not provider.requires_api_key:
            raise ValidationFailedError(f"{provider.name} doesn't use an API key")
        secret = body.api_key.strip()
        cred.encrypted_secret = encrypt_secret(secret)
        cred.masked_key = mask_secret(secret, provider.key_prefix)
        cred.status = CredentialStatus.UNTESTED
        cred.last_error = None
        cred.rotated_at = now_utc()
    if "base_url" in body.model_fields_set:
        if not provider.supports_base_url:
            raise ValidationFailedError(f"{provider.name} doesn't support a custom base URL")
        cred.base_url = _validate_base_url(body.base_url)
        if not provider.requires_api_key:
            cred.masked_key = cred.base_url or "local"
        cred.status = CredentialStatus.UNTESTED
    if "default_model" in body.model_fields_set:
        cred.default_model = body.default_model
    if body.is_default is not None:
        cred.is_default = body.is_default
        if body.is_default:
            await _clear_other_defaults(db, ctx.workspace_id, cred.provider_id, cred.id)
    await db.commit()
    counts = await _agent_counts(db, ctx.workspace_id)
    return _out(cred, counts.get(cred.id, 0))


async def delete_credential(db: AsyncSession, ctx: WorkspaceContext, credential_id: uuid.UUID) -> None:
    ctx.require(Action.MANAGE_CREDENTIALS)
    cred = await get_credential(db, ctx, credential_id)
    await db.delete(cred)  # agents keep running config; credential_id becomes NULL (FK SET NULL)
    await db.commit()


async def test_credential(db: AsyncSession, ctx: WorkspaceContext, credential_id: uuid.UUID, model: str | None = None) -> CredentialTestResult:
    ctx.require(Action.VIEW_CREDENTIALS)
    cred = await get_credential(db, ctx, credential_id)
    provider = await get_provider(db, cred.provider_id)
    model_id = model or cred.default_model or (provider.models[0]["id"] if provider.models else None)
    if not model_id:
        raise ValidationFailedError("No model to test with; set a default model", code="model_required")
    resolved = await resolve_for_credential(cred, provider, model_id)
    started = time.perf_counter()
    try:
        await get_llm_client().complete(resolved, [{"role": "user", "content": "Reply with the single word: ok"}], max_tokens=5, timeout=30)
    except ProviderError as err:
        cred.last_tested_at = now_utc()
        cred.last_error = err.message
        if err.code in {"provider_auth_failed", "provider_permission_denied"}:
            cred.status = CredentialStatus.INVALID
        await db.commit()
        return CredentialTestResult(ok=False, status=cred.status, error_code=err.code, message=err.message)
    cred.status = CredentialStatus.CONNECTED
    cred.last_tested_at = cred.last_used_at = now_utc()
    cred.last_error = None
    await db.commit()
    return CredentialTestResult(ok=True, status=cred.status, message=f"Connected to {provider.name} ({model_id})", latency_ms=int((time.perf_counter() - started) * 1000))


async def list_integrations(db: AsyncSession, ctx: WorkspaceContext) -> list[IntegrationOut]:
    providers = await list_providers(db)
    rows = await db.execute(
        select(LLMCredential.provider_id, LLMCredential.status, func.count())
        .where(LLMCredential.workspace_id == ctx.workspace_id)
        .group_by(LLMCredential.provider_id, LLMCredential.status)
    )
    by_provider: dict[str, dict[CredentialStatus, int]] = {}
    for pid, status, n in rows.all():
        by_provider.setdefault(pid, {})[status] = n
    result = []
    for p in providers:
        counts = by_provider.get(p.id, {})
        total = sum(counts.values())
        status = "connected" if counts.get(CredentialStatus.CONNECTED) or counts.get(CredentialStatus.UNTESTED) else ("error" if total else "not_connected")
        result.append(IntegrationOut(provider=p, status=status, credential_count=total))
    return result
