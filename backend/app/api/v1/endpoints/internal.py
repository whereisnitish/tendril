"""Endpoints for infrastructure components only. Public nginx returns 404 for /api/v1/internal/*."""

from __future__ import annotations

from fastapi import APIRouter, Header, Response

from app.api.deps import DB, RedisDep
from app.core.exceptions import AuthenticationError
from app.services.browser_sessions.service import authorize_live_connection

router = APIRouter(prefix="/internal", tags=["internal"], include_in_schema=False)


@router.get("/live-auth")
async def live_auth(db: DB, redis: RedisDep, x_original_uri: str = Header("", alias="X-Original-URI")) -> Response:
    """nginx `auth_request` target for the live-proxy. 204 + upstream header, or 401."""
    try:
        upstream = await authorize_live_connection(db, redis, x_original_uri)
    except AuthenticationError:
        return Response(status_code=401)
    return Response(status_code=204, headers={"X-Live-Upstream": upstream})
