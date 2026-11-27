from __future__ import annotations

import re
import uuid
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import Field, field_validator

from app.schemas.common import CamelModel

_DOMAIN = re.compile(r"^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")


class NotificationSettings(CamelModel):
    task_failures: bool = True
    approval_requests: bool = True
    weekly_digest: bool = False


class LimitSettings(CamelModel):
    #: Capped by the platform limit (MAX_CONCURRENT_EXECUTIONS_PER_WORKSPACE).
    max_concurrent_executions: int
    #: Capped by the platform limit (EXECUTION_MAX_TIMEOUT_SECONDS).
    max_execution_timeout_seconds: int
    monthly_token_budget: int | None = None


class SecuritySettings(CamelModel):
    require_approval_for_sensitive_actions: bool = True
    allow_js_execution: bool = False
    #: Optional allowlist. When non-empty, task target URLs must be on these domains (or subdomains).
    allowed_domains: list[str] = Field(default_factory=list)


class WorkspaceSettingsOut(CamelModel):
    timezone: str = "UTC"
    default_provider: str | None = None
    default_model: str | None = None
    default_credential_id: uuid.UUID | None = None
    notifications: NotificationSettings
    limits: LimitSettings
    security: SecuritySettings


# ----------------------------------------------------------------- PATCH bodies


class NotificationPatch(CamelModel):
    task_failures: bool | None = None
    approval_requests: bool | None = None
    weekly_digest: bool | None = None


class LimitPatch(CamelModel):
    max_concurrent_executions: int | None = Field(None, ge=1, le=1000)
    max_execution_timeout_seconds: int | None = Field(None, ge=30, le=86_400)
    monthly_token_budget: int | None = Field(None, ge=1_000, le=10_000_000_000)


class SecurityPatch(CamelModel):
    require_approval_for_sensitive_actions: bool | None = None
    allow_js_execution: bool | None = None
    allowed_domains: list[str] | None = Field(None, max_length=100)

    @field_validator("allowed_domains")
    @classmethod
    def _domains(cls, v: list[str] | None) -> list[str] | None:
        if v is None:
            return v
        out: list[str] = []
        for d in v:
            d = d.strip().lower().removeprefix("*.").rstrip(".")
            if not _DOMAIN.match(d):
                raise ValueError(f"'{d}' is not a valid domain name")
            if d not in out:
                out.append(d)
        return out


class WorkspaceSettingsPatch(CamelModel):
    timezone: str | None = Field(None, max_length=64)
    default_provider: str | None = Field(None, max_length=32)
    default_model: str | None = Field(None, max_length=120)
    default_credential_id: uuid.UUID | None = None
    notifications: NotificationPatch | None = None
    limits: LimitPatch | None = None
    security: SecurityPatch | None = None

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v: str | None) -> str | None:
        if v is None:
            return v
        try:
            ZoneInfo(v)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError(f"Unknown timezone '{v}'") from exc
        return v
