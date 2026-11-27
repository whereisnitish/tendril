"""Browser container provisioning.

`DockerProvisioner` starts one hardened container per execution on the
internal browser network. Containers publish no ports; only the worker (MCP)
and the live-proxy (noVNC) can reach them, and Chromium's own traffic goes
through the egress proxy.
"""

from __future__ import annotations

import asyncio
import io
import logging
import tarfile
import time
from abc import ABC, abstractmethod
from typing import Any

from app.browser.base import BrowserEndpoint, BrowserLaunchConfig, BrowserRuntimeError, BrowserStartError
from app.core.config import get_settings

logger = logging.getLogger(__name__)

LABEL_MANAGED = "agentline.managed"
LABEL_SESSION = "agentline.session_id"
LABEL_WORKSPACE = "agentline.workspace_id"
LABEL_EXECUTION = "agentline.execution_id"
LABEL_CREATED = "agentline.created_at"

MCP_PORT = 3080
VIEW_PORT = 6080
CONTROL_PORT = 6081


class Provisioner(ABC):
    @abstractmethod
    async def provision(self, config: BrowserLaunchConfig) -> BrowserEndpoint: ...

    @abstractmethod
    async def destroy(self, endpoint: BrowserEndpoint) -> None: ...

    @abstractmethod
    async def fetch_file(self, endpoint: BrowserEndpoint, path: str, max_bytes: int) -> bytes: ...

    async def list_managed(self) -> list[dict[str, Any]]:
        return []

    async def remove_by_id(self, container_id: str) -> None:  # noqa: B027 - optional
        pass


def container_name(config: BrowserLaunchConfig) -> str:
    return f"agentline-browser-{config.session_id.hex[:24]}"


class DockerProvisioner(Provisioner):
    def __init__(self) -> None:
        import docker

        self.settings = get_settings()
        self.client = docker.DockerClient(base_url=self.settings.docker_host, timeout=60)

    def _run(self, config: BrowserLaunchConfig) -> BrowserEndpoint:
        from docker.types import Mount

        s = self.settings
        name = container_name(config)
        env = {
            "SCREEN_WIDTH": str(config.viewport_width),
            "SCREEN_HEIGHT": str(config.viewport_height),
            "HEADLESS": "true" if config.headless else "false",
            "EGRESS_PROXY": s.egress_proxy_url,
            "MCP_ALLOWED_HOSTS": f"{name}:{MCP_PORT},{name}",
            "TIMEOUT_ACTION_MS": str(config.action_timeout_ms),
            "TIMEOUT_NAVIGATION_MS": str(config.navigation_timeout_ms),
            "ACCEPT_DOWNLOADS": "true" if config.accept_downloads else "false",
            "PERSIST_PROFILE": "true" if config.profile_key else "false",
        }
        mounts = []
        profile_volume = None
        if config.profile_key:
            # Named volume only (no host paths). One per workspace+agent.
            profile_volume = f"agentline-profile-{config.profile_key}"
            mounts.append(Mount(target="/profile", source=profile_volume, type="volume"))
        container = self.client.containers.run(
            s.browser_image,
            name=name,
            hostname=name,
            detach=True,
            environment=env,
            network=s.browser_network,
            labels={
                LABEL_MANAGED: "true",
                LABEL_SESSION: str(config.session_id),
                LABEL_WORKSPACE: str(config.workspace_id),
                LABEL_EXECUTION: str(config.execution_id),
                LABEL_CREATED: str(int(time.time())),
            },
            mem_limit=s.browser_mem_limit,
            memswap_limit=s.browser_mem_limit,
            nano_cpus=int(s.browser_cpus * 1_000_000_000),
            pids_limit=s.browser_pids_limit,
            shm_size=s.browser_shm_size,
            cap_drop=["ALL"],
            security_opt=["no-new-privileges:true"],
            privileged=False,
            mounts=mounts,
            auto_remove=False,
            restart_policy={"Name": "no"},
        )
        return BrowserEndpoint(
            mcp_url=f"http://{name}:{MCP_PORT}/mcp",
            view_upstream=f"{name}:{VIEW_PORT}",
            control_upstream=f"{name}:{CONTROL_PORT}",
            container_id=container.id,
            container_name=name,
            profile_volume=profile_volume,
        )

    def _wait_healthy(self, container_id: str, timeout: float) -> None:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            container = self.client.containers.get(container_id)
            state = container.attrs.get("State", {})
            if state.get("Status") in ("exited", "dead"):
                logs = container.logs(tail=20).decode(errors="replace")
                raise BrowserStartError(f"Browser container exited during startup: {logs[-500:]}")
            if (state.get("Health") or {}).get("Status") == "healthy":
                return
            time.sleep(0.5)
        raise BrowserStartError("Browser container did not become healthy in time")

    async def provision(self, config: BrowserLaunchConfig) -> BrowserEndpoint:
        import docker.errors

        try:
            endpoint = await asyncio.to_thread(self._run, config)
        except docker.errors.ImageNotFound as exc:
            raise BrowserStartError(f"Browser image '{self.settings.browser_image}' is not available") from exc
        except docker.errors.APIError as exc:
            raise BrowserStartError(f"Could not start the browser container: {exc.explanation or exc}") from exc
        try:
            await asyncio.to_thread(self._wait_healthy, endpoint.container_id or "", float(self.settings.browser_startup_timeout_seconds))
        except Exception:
            await self.destroy(endpoint)
            raise
        return endpoint

    async def destroy(self, endpoint: BrowserEndpoint) -> None:
        if endpoint.container_id:
            await self.remove_by_id(endpoint.container_id)

    async def remove_by_id(self, container_id: str) -> None:
        import docker.errors

        def _remove() -> None:
            try:
                self.client.containers.get(container_id).remove(force=True, v=True)
            except docker.errors.NotFound:
                pass

        await asyncio.to_thread(_remove)

    async def fetch_file(self, endpoint: BrowserEndpoint, path: str, max_bytes: int) -> bytes:
        if not path.startswith("/tmp/mcp-output/") or ".." in path:
            raise BrowserRuntimeError("Refusing to read a file outside the browser output directory")

        def _get() -> bytes:
            container = self.client.containers.get(endpoint.container_id or "")
            stream, stat = container.get_archive(path)
            if stat.get("size", 0) > max_bytes:
                raise BrowserRuntimeError("File is larger than the artifact size limit")
            buf = io.BytesIO()
            for chunk in stream:
                buf.write(chunk)
                if buf.tell() > max_bytes + 1024 * 1024:
                    raise BrowserRuntimeError("File is larger than the artifact size limit")
            buf.seek(0)
            with tarfile.open(fileobj=buf) as tar:
                member = next((m for m in tar.getmembers() if m.isfile()), None)
                if member is None:
                    raise BrowserRuntimeError("Downloaded path is not a regular file")
                extracted = tar.extractfile(member)
                return extracted.read(max_bytes + 1) if extracted else b""

        data = await asyncio.to_thread(_get)
        if len(data) > max_bytes:
            raise BrowserRuntimeError("File is larger than the artifact size limit")
        return data

    async def list_managed(self) -> list[dict[str, Any]]:
        def _list() -> list[dict[str, Any]]:
            out = []
            for c in self.client.containers.list(all=True, filters={"label": f"{LABEL_MANAGED}=true"}):
                out.append({"id": c.id, "name": c.name, "status": c.status, "labels": dict(c.labels)})
            return out

        return await asyncio.to_thread(_list)


class StaticProvisioner(Provisioner):
    """Development only: use one already running MCP server. Provides NO isolation."""

    async def provision(self, config: BrowserLaunchConfig) -> BrowserEndpoint:
        s = get_settings()
        if s.is_production:
            raise BrowserStartError("The static browser runtime is not allowed in production")
        view = s.browser_static_novnc_url.removeprefix("http://").removeprefix("https://").rstrip("/")
        return BrowserEndpoint(mcp_url=s.browser_static_mcp_url, view_upstream=view, control_upstream=view)

    async def destroy(self, endpoint: BrowserEndpoint) -> None:
        return None

    async def fetch_file(self, endpoint: BrowserEndpoint, path: str, max_bytes: int) -> bytes:
        raise BrowserRuntimeError("File retrieval is not supported by the static runtime")


def get_provisioner() -> Provisioner:
    return StaticProvisioner() if get_settings().browser_runtime == "static" else DockerProvisioner()
