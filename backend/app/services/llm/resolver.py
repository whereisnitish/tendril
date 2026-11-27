"""Resolve which model and which (decrypted) credential an agent execution uses.

There is deliberately no global API key: every call uses the workspace's own
credential for the agent's provider.
"""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.encryption import decrypt_secret
from app.core.exceptions import ValidationFailedError
from app.core.net_safety import resolve_and_check
from app.db.enums import CredentialStatus
from app.db.models import Agent, LLMCredential, LLMProvider
from app.services.llm.client import ResolvedModel


def litellm_model_name(provider: LLMProvider, model: str) -> str:
    return f"{provider.litellm_prefix}/{model}"


async def resolve_for_credential(cred: LLMCredential, provider: LLMProvider, model: str) -> ResolvedModel:
    api_key = decrypt_secret(cred.encrypted_secret) if cred.encrypted_secret else None
    api_base = cred.base_url if provider.supports_base_url else None
    if api_base:
        # Re-checked with DNS at call time (the stored value was only syntax-checked).
        await resolve_and_check(api_base, allow_private=get_settings().ollama_allow_private_networks)
    return ResolvedModel(
        provider=provider.id,
        model=model,
        litellm_model=litellm_model_name(provider, model),
        api_key=api_key,
        api_base=api_base,
        credential_id=str(cred.id),
    )


async def resolve_for_agent(db: AsyncSession, agent: Agent) -> ResolvedModel:
    provider = await db.get(LLMProvider, agent.llm_provider_id)
    if provider is None:
        raise ValidationFailedError("The agent's provider is not available", code="provider_unavailable")
    cred = await pick_credential(db, agent.workspace_id, provider.id, agent.credential_id)
    if cred is None:
        raise ValidationFailedError(
            f"No {provider.name} credential is configured for this agent. Add one under API keys.", code="credential_missing"
        )
    if cred.status == CredentialStatus.INVALID:
        raise ValidationFailedError(f"The {provider.name} credential '{cred.name}' was rejected by the provider. Rotate it first.", code="credential_invalid")
    return await resolve_for_credential(cred, provider, agent.llm_model)


async def pick_credential(db: AsyncSession, workspace_id: uuid.UUID, provider_id: str, credential_id: uuid.UUID | None) -> LLMCredential | None:
    """The agent's own credential, else the workspace default for the provider, else the newest one."""
    base = select(LLMCredential).where(LLMCredential.workspace_id == workspace_id, LLMCredential.provider_id == provider_id)
    if credential_id is not None:
        return await db.scalar(base.where(LLMCredential.id == credential_id))
    return await db.scalar(base.order_by(LLMCredential.is_default.desc(), LLMCredential.created_at.desc()).limit(1))
