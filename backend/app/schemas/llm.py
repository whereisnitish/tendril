from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import Field, model_validator

from app.db.enums import CredentialStatus
from app.schemas.common import CamelModel


class ModelInfo(CamelModel):
    id: str
    name: str
    context_window: int | None = None
    supports_tools: bool = True


class ProviderOut(CamelModel):
    id: str
    name: str
    description: str
    requires_api_key: bool
    supports_base_url: bool
    default_base_url: str | None
    key_prefix: str | None
    models: list[ModelInfo]


class IntegrationOut(CamelModel):
    provider: ProviderOut
    status: str  # connected | not_connected | error
    credential_count: int


class CredentialCreate(CamelModel):
    provider: str = Field(min_length=2, max_length=32)
    name: str = Field(min_length=1, max_length=80)
    #: Write-only. Never returned by any endpoint.
    api_key: str | None = Field(None, min_length=8, max_length=512)
    base_url: str | None = Field(None, max_length=300)
    default_model: str | None = Field(None, max_length=120)
    is_default: bool = False
    test_connection: bool = False


class CredentialUpdate(CamelModel):
    name: str | None = Field(None, min_length=1, max_length=80)
    #: Supplying a key rotates the stored secret.
    api_key: str | None = Field(None, min_length=8, max_length=512)
    base_url: str | None = Field(None, max_length=300)
    default_model: str | None = Field(None, max_length=120)
    is_default: bool | None = None

    @model_validator(mode="after")
    def _not_empty(self) -> CredentialUpdate:
        if not self.model_fields_set:
            raise ValueError("Nothing to update")
        return self


class CredentialOut(CamelModel):
    id: uuid.UUID
    provider: str = Field(validation_alias="provider_id")
    name: str
    masked_key: str
    base_url: str | None
    default_model: str | None
    is_default: bool
    status: CredentialStatus
    last_tested_at: datetime | None
    last_error: str | None
    last_used_at: datetime | None
    rotated_at: datetime | None
    created_at: datetime
    agent_count: int = 0


class CredentialTestResult(CamelModel):
    ok: bool
    status: CredentialStatus
    error_code: str | None = None
    message: str
    latency_ms: int | None = None
