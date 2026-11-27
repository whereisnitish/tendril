"""Real browser runtime (Docker + Playwright MCP). Opt-in: needs the browser
network, so run it inside the worker container:

    docker compose run --rm -v "$PWD/../backend/tests:/app/tests" \
      -e RUN_BROWSER_TESTS=1 -e TEST_DATABASE_URL=postgresql+asyncpg://USER:PASS@postgres:5432/agentline_test \
      -e TEST_REDIS_URL=redis://redis:6379/15 worker pytest -m browser
"""

from __future__ import annotations

import os
import socket
import uuid

import pytest

from app.browser.base import BrowserLaunchConfig
from app.browser.playwright_mcp.runtime import PlaywrightMCPRuntime
from app.browser.provisioner import DockerProvisioner
from app.browser.security import NEVER_EXPOSED, TOOL_PERMISSIONS

pytestmark = [
    pytest.mark.browser,
    pytest.mark.skipif(os.environ.get("RUN_BROWSER_TESTS") != "1", reason="set RUN_BROWSER_TESTS=1 (inside the worker container)"),
]


def _open(host: str, port: int) -> bool:
    try:
        with socket.create_connection((host, port), timeout=3):
            return True
    except OSError:
        return False


async def test_lifecycle_tools_isolation_and_cleanup() -> None:
    provisioner = DockerProvisioner()
    runtime = PlaywrightMCPRuntime(provisioner)
    endpoint = await runtime.start_session(BrowserLaunchConfig(uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), uuid.uuid4()))
    try:
        tools = {t.name for t in await runtime.list_tools()}
        assert not tools - set(TOOL_PERMISSIONS) - NEVER_EXPOSED, "unmapped MCP tool: update app/browser/security.py"
        r = await runtime.execute_tool("browser_navigate", {"url": "https://example.com"}, timeout=60)
        assert r.ok and r.page_url == "https://example.com/" and r.page_title == "Example Domain"
        shot = await runtime.execute_tool("browser_take_screenshot", {}, timeout=60)
        assert shot.images and shot.images[0][1][:4] == b"\x89PNG"
        status = await runtime.get_session_status()
        assert status.connected and status.current_url == "https://example.com/"
        await runtime.pause()
        with pytest.raises(Exception):  # noqa: B017 - RuntimePausedError
            await runtime.execute_tool("browser_snapshot", {}, timeout=10)
        await runtime.resume()
        assert _open(endpoint.container_name or "", 6080)
        assert not _open(endpoint.container_name or "", 5900)
        hc = provisioner.client.containers.get(endpoint.container_id or "").attrs["HostConfig"]
        assert hc["CapDrop"] == ["ALL"] and not hc["Privileged"] and not hc.get("PortBindings") and not hc.get("Binds")
    finally:
        await runtime.stop()
    import docker.errors

    with pytest.raises(docker.errors.NotFound):
        provisioner.client.containers.get(endpoint.container_id or "")


async def test_private_destinations_unreachable_from_browser() -> None:
    runtime = PlaywrightMCPRuntime(DockerProvisioner())
    await runtime.start_session(BrowserLaunchConfig(uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), uuid.uuid4()))
    try:
        for url in ("http://169.254.169.254/latest/meta-data/", "http://redis:6379/", "http://postgres:5432/", "http://api:8000/api/v1/health/live"):
            r = await runtime.execute_tool("browser_navigate", {"url": url}, timeout=60)
            text = r.text.lower()
            assert (not r.ok) or "403" in text or "forbidden" in text or "err_" in text, url
    finally:
        await runtime.stop()
