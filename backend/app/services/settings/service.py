"""Workspace settings, stored as overrides in `workspaces.settings` (JSONB).

Reads always merge the stored overrides onto defaults and cap limits by the
platform configuration, so lowering a platform limit takes effect immediately.
"""

from __future__ import annotations

import copy
import uuid
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import ValidationFailedError
from app.core.permissions import Action
from app.db.models import LLMCredential, LLMProvider, Workspace
from app.schemas.settings import (
    LimitSettings,
    NotificationSettings,
    SecuritySettings,
    WorkspaceSettingsOut,
    WorkspaceSettingsPatch,
)
from app.services.context import WorkspaceContext


def _deep_merge(base: dict[str, Any], patch: dict[str, Any]) -> dict[str, Any]:
    out = copy.deepcopy(base)
    for key, value in patch.items():
        if isinstance(value, dict) and isinstance(out.get(key), dict):
            out[key] = _deep_merge(out[key], value)
        else:
            out[key] = value
    return out


def effective(raw: dict[str, Any] | None) -> WorkspaceSettingsOut:
    """Stored overrides merged onto defaults, with limits capped by the platform."""
    platform = get_settings()
    raw = raw or {}
    limits = raw.get("limits") or {}
    max_conc = limits.get("max_concurrent_executions") or platform.max_concurrent_executions_per_workspace
    max_timeout = limits.get("max_execution_timeout_seconds") or platform.execution_max_timeout_seconds
    return WorkspaceSettingsOut(
        timezone=raw.get("timezone") or "UTC",
        default_provider=raw.get("default_provider"),
        default_model=raw.get("default_model"),
        default_credential_id=raw.get("default_credential_id"),
        notifications=NotificationSettings.model_validate(raw.get("notifications") or {}),
        limits=LimitSettings(
            max_concurrent_executions=min(int(max_conc), platform.max_concurrent_executions_per_workspace),
            max_execution_timeout_seconds=min(int(max_timeout), platform.execution_max_timeout_seconds),
            monthly_token_budget=limits.get("monthly_token_budget"),
        ),
        security=SecuritySettings.model_validate(raw.get("security") or {}),
    )


async def for_workspace(db: AsyncSession, workspace_id: uuid.UUID) -> WorkspaceSettingsOut:
    raw = await db.scalar(select(Workspace.settings).where(Workspace.id == workspace_id))
    return effective(raw)


def get(ctx: WorkspaceContext) -> WorkspaceSettingsOut:
    ctx.require(Action.VIEW)
    return effective(ctx.workspace.settings)


async def update(db: AsyncSession, ctx: WorkspaceContext, patch: WorkspaceSettingsPatch) -> WorkspaceSettingsOut:
    ctx.require(Action.MANAGE_SETTINGS)
    platform = get_settings()
    changes = patch.model_dump(exclude_unset=True, mode="json")

    limits = changes.get("limits") or {}
    if (n := limits.get("max_concurrent_executions")) is not None and n > platform.max_concurrent_executions_per_workspace:
        raise ValidationFailedError(
            f"maxConcurrentExecutions can't exceed the platform limit ({platform.max_concurrent_executions_per_workspace})", code="limit_exceeds_platform"
        )
    if (t := limits.get("max_execution_timeout_seconds")) is not None and t > platform.execution_max_timeout_seconds:
        raise ValidationFailedError(
            f"maxExecutionTimeoutSeconds can't exceed the platform limit ({platform.execution_max_timeout_seconds})", code="limit_exceeds_platform"
        )
    if changes.get("default_provider") is not None:
        provider = await db.get(LLMProvider, changes["default_provider"])
        if provider is None or not provider.is_enabled:
            raise ValidationFailedError(f"Unknown provider '{changes['default_provider']}'", code="unknown_provider")
    if changes.get("default_credential_id") is not None:
        cred = await db.scalar(
            select(LLMCredential).where(LLMCredential.id == uuid.UUID(changes["default_credential_id"]), LLMCredential.workspace_id == ctx.workspace_id)
        )
        if cred is None:
            raise ValidationFailedError("Credential not found in this workspace", code="credential_not_found")

    workspace = await db.get(Workspace, ctx.workspace_id)
    assert workspace is not None
    workspace.settings = _deep_merge(workspace.settings or {}, changes)
    await db.commit()
    return effective(workspace.settings)


def host_allowed(url: str, allowed_domains: list[str]) -> bool:
    """True if there is no allowlist, or the URL's host is an allowed domain or a subdomain of one."""
    if not allowed_domains:
        return True
    host = (urlsplit(url).hostname or "").rstrip(".").lower()
    return any(host == d or host.endswith(f".{d}") for d in allowed_domains)
