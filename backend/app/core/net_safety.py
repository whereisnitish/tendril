"""Outbound URL safety (SSRF protection).

Used for task target URLs, every browser navigation (before and after
redirects) and user-supplied LLM base URLs. Network-level enforcement for
browsers is done by the egress proxy; this module is the application-level
layer and the only layer for server-side requests (e.g. Ollama).
"""

from __future__ import annotations

import asyncio
import ipaddress
import socket
from urllib.parse import urlsplit

from app.core.exceptions import UnsafeUrlError

ALLOWED_SCHEMES = {"http", "https"}

#: Hostnames that resolve to internal services in our deployment or are reserved.
BLOCKED_HOSTNAMES = {
    "localhost", "postgres", "redis", "api", "nginx", "worker", "scheduler", "minio", "docker-proxy",
    "egress-proxy", "live-proxy", "metadata", "metadata.google.internal", "host.docker.internal",
    "gateway.docker.internal", "kubernetes.default", "kubernetes.default.svc",
}
#: Our own services: blocked even when private networks are allowed.
INTERNAL_SERVICE_HOSTNAMES = {
    "postgres", "redis", "api", "nginx", "worker", "scheduler", "minio", "docker-proxy", "egress-proxy",
    "live-proxy", "metadata", "metadata.google.internal",
}
BLOCKED_SUFFIXES = (".localhost", ".internal", ".local", ".svc", ".cluster.local", ".lan", ".home.arpa")

#: Always blocked, even when private networks are allowed (metadata endpoints etc.).
ALWAYS_BLOCKED_NETWORKS = [
    ipaddress.ip_network("169.254.0.0/16"),   # link-local, cloud metadata
    ipaddress.ip_network("fe80::/10"),
    ipaddress.ip_network("100.100.100.200/32"),  # Alibaba metadata
    ipaddress.ip_network("fd00:ec2::254/128"),   # AWS IMDS over IPv6
    ipaddress.ip_network("0.0.0.0/8"),
    ipaddress.ip_network("224.0.0.0/4"),      # multicast
    ipaddress.ip_network("ff00::/8"),
]


def _is_always_blocked(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return any(ip in net for net in ALWAYS_BLOCKED_NETWORKS) or ip.is_multicast or ip.is_unspecified


def ip_is_allowed(ip_str: str, *, allow_private: bool = False) -> bool:
    ip = ipaddress.ip_address(ip_str)
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    if _is_always_blocked(ip):
        return False
    if allow_private:
        return True
    return ip.is_global


def check_url_syntax(url: str, *, allow_private: bool = False) -> str:
    """Static checks (no DNS). Returns the normalised URL."""
    if not url or len(url) > 2048:
        raise UnsafeUrlError("URL is empty or too long")
    parts = urlsplit(url.strip())
    if parts.scheme.lower() not in ALLOWED_SCHEMES:
        raise UnsafeUrlError("Only http and https URLs are allowed")
    if parts.username or parts.password:
        raise UnsafeUrlError("URLs with embedded credentials are not allowed")
    host = (parts.hostname or "").rstrip(".").lower()
    if not host:
        raise UnsafeUrlError("URL has no host")
    try:
        literal = ipaddress.ip_address(host)
    except ValueError:
        literal = None
    if literal is not None:
        if not ip_is_allowed(str(literal), allow_private=allow_private):
            raise UnsafeUrlError("This address is not allowed (private, loopback or reserved)")
    else:
        if not allow_private:
            if host in BLOCKED_HOSTNAMES or host.endswith(BLOCKED_SUFFIXES):
                raise UnsafeUrlError("This host is not allowed")
            if "." not in host:
                raise UnsafeUrlError("Single-label hostnames are not allowed")
        elif host in INTERNAL_SERVICE_HOSTNAMES or host.startswith("metadata"):
            raise UnsafeUrlError("This host is not allowed")
    try:
        _ = parts.port  # raises on invalid port
    except ValueError as exc:
        raise UnsafeUrlError("Invalid port") from exc
    return parts.geturl()


async def resolve_and_check(url: str, *, allow_private: bool = False) -> str:
    """Static checks plus DNS resolution: every resolved address must be allowed."""
    url = check_url_syntax(url, allow_private=allow_private)
    parts = urlsplit(url)
    host = parts.hostname or ""
    port = parts.port or (443 if parts.scheme == "https" else 80)
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise UnsafeUrlError("Host could not be resolved", code="unresolvable_host") from exc
    addresses = {info[4][0] for info in infos}
    if not addresses:
        raise UnsafeUrlError("Host could not be resolved", code="unresolvable_host")
    for address in addresses:
        if not ip_is_allowed(address, allow_private=allow_private):
            raise UnsafeUrlError("This host resolves to a private, loopback or reserved address")
    return url
