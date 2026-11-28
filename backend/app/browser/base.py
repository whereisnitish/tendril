"""Browser runtime abstraction.

The orchestrator depends only on `BrowserRuntime`. `PlaywrightMCPRuntime` is
the current implementation; direct Playwright or a remote browser grid can be
added as other implementations without touching orchestration code.
"""

from __future__ import annotations

import uuid
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Literal

LiveMode = Literal["view", "control"]


class BrowserRuntimeError(RuntimeError):
    code = "browser_error"


class BrowserStartError(BrowserRuntimeError):
    code = "browser_start_failed"


class BrowserDisconnectedError(BrowserRuntimeError):
    code = "browser_disconnected"


class ToolTimeoutError(BrowserRuntimeError):
    code = "tool_timeout"


class RuntimePausedError(BrowserRuntimeError):
    code = "runtime_paused"


@dataclass(frozen=True, slots=True)
class BrowserLaunchConfig:
    session_id: uuid.UUID
    workspace_id: uuid.UUID
    execution_id: uuid.UUID
    agent_id: uuid.UUID
    headless: bool = False
    viewport_width: int = 1280
    viewport_height: int = 800
    navigation_timeout_ms: int = 30_000
    action_timeout_ms: int = 10_000
    accept_downloads: bool = False
    #: Named-volume key for a persistent profile (per workspace + agent), or None.
    profile_key: str | None = None


@dataclass(frozen=True, slots=True)
class BrowserEndpoint:
    """Where a provisioned browser can be reached (internal network addresses)."""

    mcp_url: str
    view_upstream: str
    control_upstream: str
    container_id: str | None = None
    container_name: str | None = None
    profile_volume: str | None = None


@dataclass(frozen=True, slots=True)
class ToolSpec:
    name: str
    description: str
    input_schema: dict[str, Any]


@dataclass(slots=True)
class ToolResult:
    ok: bool
    text: str
    images: list[tuple[str, bytes]] = field(default_factory=list)
    page_url: str | None = None
    page_title: str | None = None
    downloads: list[tuple[str, str]] = field(default_factory=list)  # (filename, path in browser)
    error: str | None = None


@dataclass(slots=True)
class SessionStatus:
    connected: bool
    paused: bool
    current_url: str | None
    page_title: str | None
    detail: str | None = None


class BrowserRuntime(ABC):
    @abstractmethod
    async def start_session(self, config: BrowserLaunchConfig) -> BrowserEndpoint: ...

    @abstractmethod
    async def list_tools(self) -> list[ToolSpec]: ...

    @abstractmethod
    async def execute_tool(self, tool_name: str, arguments: dict[str, Any], *, timeout: float) -> ToolResult: ...

    @abstractmethod
    async def get_session_status(self) -> SessionStatus: ...

    @abstractmethod
    def live_view_upstream(self, mode: LiveMode) -> str:
        """Internal `host:port` of the noVNC websocket for `mode` (behind the live-proxy)."""

    @abstractmethod
    async def pause(self) -> None:
        """Refuse further actions until resumed (the in-flight action, if any, completes)."""

    @abstractmethod
    async def resume(self) -> None: ...

    @abstractmethod
    async def fetch_file(self, path: str, max_bytes: int) -> bytes:
        """Read a file produced inside the browser sandbox (e.g. a download)."""

    async def capture_screenshot(self, *, timeout: float = 5.0) -> tuple[str, bytes] | None:
        """Best-effort image of the current page as (mime, data), or None if unsupported.

        Used for the final snapshot shown after a run; it is not an agent action.
        """
        return None

    @abstractmethod
    async def stop(self) -> None:
        """Close the session and release every resource. Idempotent."""

    async def attach(self, endpoint: BrowserEndpoint) -> None:
        """Connect to a browser that is already running (kept open by an earlier run).

        Raises if the browser is gone. Runtimes that can't reuse browsers raise
        NotImplementedError, and the caller starts a new one instead.
        """
        raise NotImplementedError

    async def detach(self) -> None:
        """Disconnect but leave the browser running for a later `attach`.

        Runtimes that can't keep browsers fall back to `stop()`.
        """
        await self.stop()
