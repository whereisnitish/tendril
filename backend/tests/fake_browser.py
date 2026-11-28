"""In-memory BrowserRuntime that mimics Playwright MCP 0.0.48 results."""

from __future__ import annotations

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
)

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32

TOOLS = [
    ToolSpec("browser_navigate", "Navigate to a URL", {"type": "object", "properties": {"url": {"type": "string"}}, "required": ["url"]}),
    ToolSpec("browser_click", "Click", {"type": "object", "properties": {"element": {"type": "string"}, "ref": {"type": "string"}}, "required": ["element", "ref"]}),
    ToolSpec("browser_type", "Type", {"type": "object", "properties": {"element": {"type": "string"}, "ref": {"type": "string"}, "text": {"type": "string"}}}),
    ToolSpec("browser_snapshot", "Snapshot", {"type": "object", "properties": {}}),
    ToolSpec("browser_take_screenshot", "Screenshot", {"type": "object", "properties": {}}),
    ToolSpec("browser_evaluate", "Run JS", {"type": "object", "properties": {"function": {"type": "string"}}}),
    ToolSpec("browser_file_upload", "Upload", {"type": "object", "properties": {"paths": {"type": "array"}}}),
    ToolSpec("browser_close", "Close", {"type": "object", "properties": {}}),
]


def page(url: str, title: str, body: str = "- heading \"Products\" [ref=e1]") -> str:
    return f"### Ran Playwright code\n```js\nawait page.goto('{url}');\n```\n\n### Page state\n- Page URL: {url}\n- Page Title: {title}\n- Page Snapshot:\n```yaml\n{body}\n```"


class FakeBrowser(BrowserRuntime):
    instances: list[FakeBrowser] = []
    #: Running "containers": id -> last page URL. Survive `detach`, removed by `stop`.
    containers: dict[str, str] = {}
    started_count = 0

    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.started = False
        self.stopped = False
        self.paused = False
        self.url = "about:blank"
        #: url -> (final_url, title, body) to simulate redirects and content.
        self.pages: dict[str, tuple[str, str, str]] = {}
        self.disconnect_on: str | None = None
        self.container_id: str | None = None
        self.attached = False
        self.detached = False
        FakeBrowser.instances.append(self)

    async def start_session(self, config: BrowserLaunchConfig) -> BrowserEndpoint:
        self.started = True
        self.config = config
        FakeBrowser.started_count += 1
        self.container_id = f"fake-{FakeBrowser.started_count}"
        FakeBrowser.containers[self.container_id] = self.url
        name = self.container_id
        return BrowserEndpoint(mcp_url=f"http://{name}/mcp", view_upstream=f"{name}:6080", control_upstream=f"{name}:6081", container_id=name, container_name=name)

    async def attach(self, endpoint: BrowserEndpoint) -> None:
        if endpoint.container_id not in FakeBrowser.containers:
            raise BrowserStartError("Could not connect to the browser's MCP server")
        self.started = self.attached = True
        self.container_id = endpoint.container_id
        self.url = FakeBrowser.containers[endpoint.container_id]

    async def detach(self) -> None:
        if self.container_id in FakeBrowser.containers:
            FakeBrowser.containers[self.container_id] = self.url
        self.detached = True
        self.stopped = True  # this connection is closed; the container lives on

    async def list_tools(self) -> list[ToolSpec]:
        return TOOLS

    async def execute_tool(self, tool_name: str, arguments: dict[str, Any], *, timeout: float) -> ToolResult:
        if self.paused:
            raise RuntimePausedError("paused")
        self.calls.append((tool_name, arguments))
        if self.disconnect_on == tool_name:
            raise BrowserDisconnectedError("Lost connection to the browser")
        if tool_name == "browser_navigate":
            target = arguments["url"]
            final, title, body = self.pages.get(target, (target, "Example Domain", "- heading \"Example\" [ref=e1]"))
            self.url = final
            return ToolResult(ok=True, text=page(final, title, body), page_url=final, page_title=title)
        if tool_name == "browser_take_screenshot":
            return ToolResult(ok=True, text="### Result\nTook screenshot", images=[("image/png", PNG)], page_url=self.url, page_title="Example Domain")
        return ToolResult(ok=True, text=page(self.url, "Example Domain"), page_url=self.url, page_title="Example Domain")

    async def get_session_status(self) -> SessionStatus:
        return SessionStatus(connected=self.started and not self.stopped, paused=self.paused, current_url=self.url, page_title=None)

    def live_view_upstream(self, mode: LiveMode) -> str:
        return "fake:6081" if mode == "control" else "fake:6080"

    async def pause(self) -> None:
        self.paused = True

    async def resume(self) -> None:
        self.paused = False

    async def fetch_file(self, path: str, max_bytes: int) -> bytes:
        return b"file"

    async def stop(self) -> None:
        self.stopped = True
        FakeBrowser.containers.pop(self.container_id or "", None)
