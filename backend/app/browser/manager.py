"""Creates browser runtimes and records their sessions in the database."""

from __future__ import annotations

import uuid
from collections.abc import Callable

from sqlalchemy.ext.asyncio import AsyncSession

from app.browser.base import BrowserEndpoint, BrowserLaunchConfig, BrowserRuntime
from app.browser.playwright_mcp.runtime import PlaywrightMCPRuntime
from app.browser.provisioner import get_provisioner
from app.core.security import now_utc
from app.db.enums import BrowserSessionStatus, ToolPermission
from app.db.models import Agent, BrowserSession
from app.schemas.agents import BrowserConfig

RuntimeFactory = Callable[[], BrowserRuntime]

_factory: RuntimeFactory | None = None


def default_runtime_factory() -> BrowserRuntime:
    return PlaywrightMCPRuntime(get_provisioner())


def get_runtime_factory() -> RuntimeFactory:
    return _factory or default_runtime_factory


def set_runtime_factory(factory: RuntimeFactory | None) -> None:
    """Override how runtimes are created (tests, alternative runtimes)."""
    global _factory
    _factory = factory


def launch_config_for(agent: Agent, session_id: uuid.UUID, execution_id: uuid.UUID, *, persist_available: bool = True) -> BrowserLaunchConfig:
    cfg = BrowserConfig.model_validate(agent.browser_config or {})
    profile_key = f"{agent.workspace_id.hex[:12]}-{agent.id.hex[:12]}" if cfg.persist_session and persist_available else None
    return BrowserLaunchConfig(
        session_id=session_id,
        workspace_id=agent.workspace_id,
        execution_id=execution_id,
        agent_id=agent.id,
        headless=cfg.headless,
        viewport_width=cfg.viewport.width,
        viewport_height=cfg.viewport.height,
        navigation_timeout_ms=cfg.navigation_timeout_ms,
        action_timeout_ms=cfg.action_timeout_ms,
        accept_downloads=ToolPermission.DOWNLOAD in agent.allowed_tools,
        profile_key=profile_key,
    )


async def record_session_started(db: AsyncSession, session: BrowserSession, endpoint: BrowserEndpoint) -> None:
    session.status = BrowserSessionStatus.READY
    session.container_id = endpoint.container_id
    session.container_name = endpoint.container_name
    session.mcp_url = endpoint.mcp_url
    session.novnc_view_url = endpoint.view_upstream
    session.novnc_control_url = endpoint.control_upstream
    session.profile_volume = endpoint.profile_volume
    session.started_at = session.last_heartbeat_at = now_utc()
    await db.commit()
