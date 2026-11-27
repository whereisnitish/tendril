"""ASGI middleware: request id, security headers, body size limit, default rate limit."""

from __future__ import annotations

import json
import uuid

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.config import get_settings
from app.core.exceptions import RateLimitedError
from app.core.logging import request_id_var
from app.core.rate_limit import enforce_rate_limit

SECURITY_HEADERS = [
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"DENY"),
    (b"referrer-policy", b"no-referrer"),
    (b"cross-origin-opener-policy", b"same-origin"),
]


def _error_body(code: str, message: str) -> bytes:
    return json.dumps({"error": {"code": code, "message": message, "details": None}, "requestId": request_id_var.get()}).encode()


class RequestContextMiddleware:
    """Assigns a request id and adds security headers."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return
        incoming = dict(scope.get("headers", [])).get(b"x-request-id", b"").decode()[:64]
        rid = incoming if incoming and incoming.replace("-", "").isalnum() else uuid.uuid4().hex
        token = request_id_var.set(rid)

        async def _send(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                headers.append((b"x-request-id", rid.encode()))
                headers.extend(SECURITY_HEADERS)
                message["headers"] = headers
            await send(message)

        try:
            await self.app(scope, receive, _send)
        finally:
            request_id_var.reset(token)


class BodySizeLimitMiddleware:
    """Rejects bodies above MAX_REQUEST_BYTES, by header and by counting streamed bytes."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app
        self.limit = get_settings().max_request_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        length = dict(scope.get("headers", [])).get(b"content-length")
        if length and length.isdigit() and int(length) > self.limit:
            await _respond(send, 413, "payload_too_large", "Request body is too large")
            return
        received = 0

        async def _receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.limit:
                    raise _TooLarge()
            return message

        try:
            await self.app(scope, _receive, send)
        except _TooLarge:
            await _respond(send, 413, "payload_too_large", "Request body is too large")


class RateLimitMiddleware:
    """Default per-client limit for every API request (stricter limits live on auth routes)."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app
        self.per_minute = get_settings().rate_limit_default_per_minute

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or not scope["path"].startswith("/api/") or "/health/" in scope["path"]:
            await self.app(scope, receive, send)
            return
        client = scope.get("client")
        key = client[0] if client else "unknown"
        try:
            await enforce_rate_limit(scope["app"].state.redis, f"global:{key}", self.per_minute)
        except RateLimitedError:
            await _respond(send, 429, "rate_limited", "Too many requests", extra=[(b"retry-after", b"60")])
            return
        await self.app(scope, receive, send)


class _TooLarge(Exception):
    pass


async def _respond(send: Send, status: int, code: str, message: str, extra: list[tuple[bytes, bytes]] | None = None) -> None:
    body = _error_body(code, message)
    headers = [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode()), *(extra or [])]
    await send({"type": "http.response.start", "status": status, "headers": headers})
    await send({"type": "http.response.body", "body": body})
