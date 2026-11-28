"""`BrowserRuntime` backed by the Playwright MCP server (streamable HTTP at /mcp).

One runtime instance = one execution = one MCP session kept open for the
whole run, to a browser container it either started (`start_session`) or that an
earlier chat run left open (`attach`). The container runs Playwright MCP with
`--shared-browser-context`, so closing the MCP session (`detach`) leaves the
browser, its tabs and logins as they were. `start_session`/`attach` and
`stop`/`detach` must be called from the same asyncio task (the MCP SDK uses anyio
cancel scopes).
"""

from __future__ import annotations

import asyncio
import logging
from contextlib import AsyncExitStack
from typing import Any

from app.browser.base import (
    BrowserDisconnectedError,
    BrowserEndpoint,
    BrowserLaunchConfig,
    BrowserRuntime,
    BrowserStartError,
    LiveMode,
    RuntimePausedError,
    SessionStatus,
    ToolResult,
    ToolSpec,
    ToolTimeoutError,
)
from app.browser.playwright_mcp.parsing import parse_call_result
from app.browser.provisioner import Provisioner

logger = logging.getLogger(__name__)


class PlaywrightMCPRuntime(BrowserRuntime):
    def __init__(self, provisioner: Provisioner) -> None:
        self.provisioner = provisioner
        self.endpoint: BrowserEndpoint | None = None
        self._stack: AsyncExitStack | None = None
        self._session: Any = None
        self._tools: list[ToolSpec] | None = None
        self._paused = False
        self._connected = False
        self._current_url: str | None = None
        self._title: str | None = None
        self._lock = asyncio.Lock()

    async def start_session(self, config: BrowserLaunchConfig) -> BrowserEndpoint:
        self.endpoint = await self.provisioner.provision(config)
        try:
            await self._connect(self.endpoint.mcp_url)
        except Exception:
            await self.stop()
            raise
        return self.endpoint

    async def attach(self, endpoint: BrowserEndpoint) -> None:
        self.endpoint = endpoint
        try:
            await self._connect(endpoint.mcp_url, attempts=2)
        except BrowserStartError:
            self.endpoint = None  # not ours to destroy here; the caller decides
            raise

    async def _connect(self, url: str, attempts: int = 10) -> None:
        from mcp import ClientSession
        from mcp.client.streamable_http import streamable_http_client

        last: Exception | None = None
        for attempt in range(attempts):
            stack = AsyncExitStack()
            try:
                read, write = await stack.enter_async_context(streamable_http_client(url))
                session = await stack.enter_async_context(ClientSession(read, write))
                await asyncio.wait_for(session.initialize(), timeout=20)
                self._stack, self._session, self._connected = stack, session, True
                return
            except Exception as exc:  # noqa: BLE001 - retried, then surfaced
                last = exc
                await stack.aclose()
                await asyncio.sleep(min(5.0, 0.5 * (attempt + 1)))
        raise BrowserStartError(f"Could not connect to the browser's MCP server: {type(last).__name__}")

    async def list_tools(self) -> list[ToolSpec]:
        if self._tools is None:
            result = await self._call(lambda s: s.list_tools(), timeout=20)
            self._tools = [ToolSpec(name=t.name, description=t.description or "", input_schema=dict(t.input_schema or {})) for t in result.tools]
        return self._tools

    async def capture_screenshot(self, *, timeout: float = 5.0) -> tuple[str, bytes] | None:
        result = await self._call(lambda s: s.call_tool("browser_take_screenshot", {"type": "jpeg"}), timeout=timeout)
        images = parse_call_result(result).images
        return images[0] if images else None

    async def execute_tool(self, tool_name: str, arguments: dict[str, Any], *, timeout: float) -> ToolResult:
        if self._paused:
            raise RuntimePausedError("The browser session is paused")
        result = await self._call(lambda s: s.call_tool(tool_name, arguments), timeout=timeout)
        parsed = parse_call_result(result)
        if parsed.page_url:
            self._current_url = parsed.page_url
        if parsed.page_title is not None:
            self._title = parsed.page_title
        return parsed

    async def _call(self, fn: Any, *, timeout: float) -> Any:
        if self._session is None or not self._connected:
            raise BrowserDisconnectedError("The browser session is not connected")
        async with self._lock:  # one action at a time per browser
            try:
                return await asyncio.wait_for(fn(self._session), timeout=timeout)
            except TimeoutError as exc:
                raise ToolTimeoutError(f"Browser action timed out after {timeout:.0f}s") from exc
            except (ConnectionError, OSError) as exc:
                self._connected = False
                raise BrowserDisconnectedError("Lost connection to the browser") from exc
            except Exception as exc:
                # MCP transport failures surface as various SDK exceptions.
                if "closed" in str(exc).lower() or "connect" in type(exc).__name__.lower():
                    self._connected = False
                    raise BrowserDisconnectedError("Lost connection to the browser") from exc
                raise

    async def get_session_status(self) -> SessionStatus:
        return SessionStatus(connected=self._connected, paused=self._paused, current_url=self._current_url, page_title=self._title)

    def live_view_upstream(self, mode: LiveMode) -> str:
        if self.endpoint is None:
            raise BrowserDisconnectedError("No browser session")
        return self.endpoint.control_upstream if mode == "control" else self.endpoint.view_upstream

    async def pause(self) -> None:
        # Waits for any in-flight action to finish, then blocks new ones.
        async with self._lock:
            self._paused = True

    async def resume(self) -> None:
        self._paused = False

    async def fetch_file(self, path: str, max_bytes: int) -> bytes:
        if self.endpoint is None:
            raise BrowserDisconnectedError("No browser session")
        return await self.provisioner.fetch_file(self.endpoint, path, max_bytes)

    async def _disconnect(self) -> None:
        self._connected = False
        if self._stack is not None:
            try:
                await self._stack.aclose()
            except Exception:  # noqa: BLE001 - teardown must continue
                logger.warning("Error while closing the MCP session", exc_info=True)
            self._stack, self._session = None, None

    async def detach(self) -> None:
        """Close only the MCP session; the container and its browser keep running."""
        await self._disconnect()
        self.endpoint = None

    async def stop(self) -> None:
        await self._disconnect()
        if self.endpoint is not None:
            try:
                await self.provisioner.destroy(self.endpoint)
            finally:
                self.endpoint = None
