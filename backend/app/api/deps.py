"""Request dependencies: DB session, Redis, current user, workspace context, RBAC."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from typing import Annotated

from fastapi import Depends, Header, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from redis.asyncio import Redis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AuthenticationError, NotFoundError
from app.core.permissions import Action
from app.core.rate_limit import enforce_rate_limit
from app.core.security import decode_token
from app.db.models import User, Workspace, WorkspaceMember
from app.db.session import get_db
from app.services.context import WorkspaceContext

_bearer = HTTPBearer(auto_error=False)

DB = Annotated[AsyncSession, Depends(get_db)]


def get_redis(request: Request) -> Redis:
    return request.app.state.redis


RedisDep = Annotated[Redis, Depends(get_redis)]


async def get_current_user(
    db: DB,
    creds: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> User:
    if creds is None or creds.scheme.lower() != "bearer":
        raise AuthenticationError()
    payload = decode_token(creds.credentials, "access")
    return await load_active_user(db, payload["sub"])


async def load_active_user(db: AsyncSession, user_id: str) -> User:
    try:
        uid = uuid.UUID(user_id)
    except ValueError as exc:
        raise AuthenticationError("Invalid token", code="invalid_token") from exc
    user = await db.get(User, uid)
    if user is None or not user.is_active:
        raise AuthenticationError("Account not found or disabled", code="invalid_token")
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


async def resolve_workspace(db: AsyncSession, user: User, workspace_id: uuid.UUID | None) -> WorkspaceContext:
    """Membership-checked workspace for `user`. Defaults to their oldest membership."""
    stmt = select(WorkspaceMember, Workspace).join(Workspace, Workspace.id == WorkspaceMember.workspace_id).where(WorkspaceMember.user_id == user.id)
    if workspace_id is not None:
        stmt = stmt.where(WorkspaceMember.workspace_id == workspace_id)
    else:
        stmt = stmt.order_by(WorkspaceMember.created_at).limit(1)
    row = (await db.execute(stmt)).first()
    if row is None:
        # Same response whether the workspace doesn't exist or the user isn't a member.
        raise NotFoundError("Workspace not found")
    member, workspace = row
    return WorkspaceContext(user=user, workspace=workspace, role=member.role)


async def get_workspace_context(
    db: DB,
    user: CurrentUser,
    x_workspace_id: Annotated[uuid.UUID | None, Header(alias="X-Workspace-Id")] = None,
) -> WorkspaceContext:
    return await resolve_workspace(db, user, x_workspace_id)


Ctx = Annotated[WorkspaceContext, Depends(get_workspace_context)]


def require(action: Action) -> Callable[..., WorkspaceContext]:
    """Dependency factory: workspace context + minimum role for `action`."""

    async def _dep(ctx: Ctx) -> WorkspaceContext:
        ctx.require(action)
        return ctx

    return _dep


def rate_limit(scope: str, per_minute: int, by: str = "ip") -> Callable[..., None]:
    async def _dep(request: Request) -> None:
        key = request.client.host if (by == "ip" and request.client) else "unknown"
        await enforce_rate_limit(request.app.state.redis, f"{scope}:{key}", per_minute)

    return _dep
