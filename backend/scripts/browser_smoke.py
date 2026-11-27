"""End-to-end check of the browser runtime. Run on the browser network, e.g.:

    docker compose run --rm worker python scripts/browser_smoke.py

Provisions a real browser container, drives it over MCP, checks network
isolation and that VNC is not reachable directly, then tears it down.
Exits non-zero on any failure.
"""

from __future__ import annotations

import asyncio
import socket
import sys
import uuid

from app.browser.base import BrowserLaunchConfig
from app.browser.playwright_mcp.runtime import PlaywrightMCPRuntime
from app.browser.provisioner import DockerProvisioner
from app.browser.security import TOOL_PERMISSIONS

failures: list[str] = []


def check(label: str, ok: bool, detail: str = "") -> None:
    print(f"[{'PASS' if ok else 'FAIL'}] {label}{(' - ' + detail) if detail else ''}")
    if not ok:
        failures.append(label)


def tcp_open(host: str, port: int) -> bool:
    try:
        with socket.create_connection((host, port), timeout=3):
            return True
    except OSError:
        return False


async def main() -> int:
    provisioner = DockerProvisioner()
    runtime = PlaywrightMCPRuntime(provisioner)
    cfg = BrowserLaunchConfig(session_id=uuid.uuid4(), workspace_id=uuid.uuid4(), execution_id=uuid.uuid4(), agent_id=uuid.uuid4())
    endpoint = await runtime.start_session(cfg)
    try:
        check("container started and MCP connected", endpoint.container_name is not None, endpoint.container_name or "")
        tools = {t.name for t in await runtime.list_tools()}
        check("MCP tools listed", {"browser_navigate", "browser_click", "browser_snapshot"} <= tools, f"{len(tools)} tools")
        unknown = tools - set(TOOL_PERMISSIONS) - {"browser_close", "browser_install", "browser_file_upload", "browser_resize"}
        check("every MCP tool is mapped or explicitly blocked", not unknown, ", ".join(sorted(unknown)))

        r = await runtime.execute_tool("browser_navigate", {"url": "https://example.com"}, timeout=60)
        check("navigate to a public site via egress proxy", r.ok and r.page_url == "https://example.com/", r.error or r.page_url or "")
        check("page title parsed", r.page_title == "Example Domain", r.page_title or "")

        shot = await runtime.execute_tool("browser_take_screenshot", {}, timeout=60)
        check("screenshot returned as image", bool(shot.images) and shot.images[0][1][:4] == b"\x89PNG", f"{len(shot.images)} image(s)")

        r = await runtime.execute_tool("browser_navigate", {"url": "http://169.254.169.254/latest/meta-data/"}, timeout=60)
        blocked = (not r.ok) or "403" in r.text or "ERR_" in r.text or "Forbidden" in r.text or "denied" in r.text.lower()
        check("metadata endpoint blocked at the network layer", blocked, (r.error or r.text)[:120])

        check("view websockify reachable on the browser network", tcp_open(endpoint.container_name or "", 6080))
        check("raw VNC (5900) not reachable from outside the container", not tcp_open(endpoint.container_name or "", 5900))
        check("raw VNC control (5901) not reachable from outside the container", not tcp_open(endpoint.container_name or "", 5901))

        container = provisioner.client.containers.get(endpoint.container_id or "")
        hc = container.attrs["HostConfig"]
        check("capabilities dropped", hc.get("CapDrop") == ["ALL"], str(hc.get("CapDrop")))
        check("no-new-privileges", "no-new-privileges:true" in (hc.get("SecurityOpt") or []))
        check("not privileged", hc.get("Privileged") is False)
        check("no published ports", not hc.get("PortBindings"))
        check("no host bind mounts", not hc.get("Binds"))
        check("memory limit set", (hc.get("Memory") or 0) > 0)
        check("pids limit set", (hc.get("PidsLimit") or 0) > 0)
    finally:
        await runtime.stop()

    import docker.errors

    try:
        provisioner.client.containers.get(endpoint.container_id or "")
        check("container removed on stop", False)
    except docker.errors.NotFound:
        check("container removed on stop", True)

    print(f"\n{'ALL CHECKS PASSED' if not failures else f'{len(failures)} FAILED'}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
