from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import Field, field_validator

from app.db.enums import AgentStatus, ToolPermission
from app.schemas.common import CamelModel

AGENT_ICONS = {"bot", "search", "shopping-cart", "chart", "file-text", "globe", "mail", "shield", "database", "zap"}
AGENT_COLORS = {"violet", "blue", "emerald", "amber", "rose", "cyan"}

#: Permissions granted when none are specified. Download and JS are opt-in.
DEFAULT_TOOL_PERMISSIONS: dict[ToolPermission, bool] = {
    ToolPermission.NAVIGATE: True,
    ToolPermission.CLICK: True,
    ToolPermission.TYPE: True,
    ToolPermission.FILL_FORM: True,
    ToolPermission.SCREENSHOT: True,
    ToolPermission.EXTRACT: True,
    ToolPermission.READ_BROWSER_INFO: True,
    ToolPermission.DOWNLOAD: False,
    ToolPermission.EXECUTE_JS: False,
}


class Viewport(CamelModel):
    width: int = Field(1280, ge=320, le=2560)
    height: int = Field(800, ge=240, le=1600)


class BrowserConfig(CamelModel):
    browser: Literal["chromium"] = "chromium"
    #: Headed (false) is needed for the noVNC live view.
    headless: bool = False
    navigation_timeout_ms: int = Field(30_000, ge=1_000, le=120_000)
    action_timeout_ms: int = Field(10_000, ge=500, le=60_000)
    persist_session: bool = False
    capture_screenshots: bool = True
    viewport: Viewport = Field(default_factory=Viewport)
    max_browser_actions: int = Field(60, ge=1, le=500)


class LLMConfig(CamelModel):
    provider: str = Field(min_length=2, max_length=32)
    model: str = Field(min_length=1, max_length=120)
    credential_id: uuid.UUID | None = None
    temperature: float = Field(0.2, ge=0, le=2)
    max_tokens: int | None = Field(None, ge=64, le=32_000)
    max_steps: int = Field(30, ge=1, le=200)
    max_token_budget: int | None = Field(None, ge=1_000, le=20_000_000)


class AgentBase(CamelModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field("", max_length=1000)
    icon: str = "bot"
    color: str = "violet"
    system_prompt: str = Field("", max_length=20_000)
    instructions: str = Field("", max_length=20_000)

    @field_validator("icon")
    @classmethod
    def _icon(cls, v: str) -> str:
        if v not in AGENT_ICONS:
            raise ValueError(f"icon must be one of {sorted(AGENT_ICONS)}")
        return v

    @field_validator("color")
    @classmethod
    def _color(cls, v: str) -> str:
        if v not in AGENT_COLORS:
            raise ValueError(f"color must be one of {sorted(AGENT_COLORS)}")
        return v


class AgentCreate(AgentBase):
    llm: LLMConfig
    browser: BrowserConfig = Field(default_factory=BrowserConfig)
    tool_permissions: dict[ToolPermission, bool] | None = None
    require_approval_for_sensitive_actions: bool = True


class AgentUpdate(CamelModel):
    name: str | None = Field(None, min_length=1, max_length=120)
    description: str | None = Field(None, max_length=1000)
    icon: str | None = None
    color: str | None = None
    system_prompt: str | None = Field(None, max_length=20_000)
    instructions: str | None = Field(None, max_length=20_000)
    llm: LLMConfig | None = None
    browser: BrowserConfig | None = None
    tool_permissions: dict[ToolPermission, bool] | None = None
    require_approval_for_sensitive_actions: bool | None = None

    @field_validator("icon")
    @classmethod
    def _icon(cls, v: str | None) -> str | None:
        if v is not None and v not in AGENT_ICONS:
            raise ValueError(f"icon must be one of {sorted(AGENT_ICONS)}")
        return v

    @field_validator("color")
    @classmethod
    def _color(cls, v: str | None) -> str | None:
        if v is not None and v not in AGENT_COLORS:
            raise ValueError(f"color must be one of {sorted(AGENT_COLORS)}")
        return v


class AgentStats(CamelModel):
    executions_total: int = 0
    executions_completed: int = 0
    executions_failed: int = 0
    running: int = 0
    avg_duration_seconds: float | None = None
    success_rate: float | None = None


class AgentOut(AgentBase):
    id: uuid.UUID
    status: AgentStatus
    llm: LLMConfig
    browser: BrowserConfig
    tool_permissions: dict[ToolPermission, bool]
    require_approval_for_sensitive_actions: bool
    stats: AgentStats
    last_execution_at: datetime | None
    created_by_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime
    archived_at: datetime | None


class AgentListQuery(CamelModel):
    search: str | None = Field(None, max_length=120)
    status: AgentStatus | None = None
    provider: str | None = None
    include_archived: bool = False
    sort: Literal["name", "-name", "created_at", "-created_at", "last_execution_at", "-last_execution_at"] = "-created_at"
