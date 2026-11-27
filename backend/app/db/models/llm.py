from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, Timestamps, UUIDPrimaryKey, pg_enum
from app.db.enums import CredentialStatus


class LLMProvider(Timestamps, Base):
    """Catalog of supported providers (seeded by migration, editable by operators)."""

    __tablename__ = "llm_providers"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    description: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    litellm_prefix: Mapped[str] = mapped_column(String(32), nullable=False)
    requires_api_key: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    supports_base_url: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    default_base_url: Mapped[str | None] = mapped_column(String(300))
    key_prefix: Mapped[str | None] = mapped_column(String(16))
    models: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False, default=list)
    is_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class LLMCredential(UUIDPrimaryKey, Timestamps, Base):
    """A workspace's own provider key. `encrypted_secret` is Fernet ciphertext."""

    __tablename__ = "llm_credentials"

    workspace_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False, index=True)
    provider_id: Mapped[str] = mapped_column(String(32), ForeignKey("llm_providers.id"), nullable=False)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    encrypted_secret: Mapped[str | None] = mapped_column(Text)
    masked_key: Mapped[str] = mapped_column(String(40), nullable=False)
    base_url: Mapped[str | None] = mapped_column(String(300))
    default_model: Mapped[str | None] = mapped_column(String(120))
    is_default: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    status: Mapped[CredentialStatus] = mapped_column(pg_enum(CredentialStatus, "credential_status"), nullable=False, default=CredentialStatus.UNTESTED)
    last_tested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error: Mapped[str | None] = mapped_column(String(500))
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    rotated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"))

    __table_args__ = (
        UniqueConstraint("workspace_id", "name"),
        Index("ix_llm_credentials_workspace_provider", "workspace_id", "provider_id"),
    )
