from __future__ import annotations

from fastapi import APIRouter, Depends, Request, status

from app.api.deps import DB, CurrentUser, rate_limit
from app.core.config import get_settings
from app.schemas.auth import (
    AuthResponse,
    LoginRequest,
    LogoutRequest,
    PasswordResetConfirm,
    PasswordResetRequest,
    RefreshRequest,
    RegisterRequest,
    TokenPair,
    UserOut,
    WorkspaceSummary,
)
from app.schemas.common import Message
from app.services.auth import service as auth
from app.services.workspaces import service as workspaces

router = APIRouter(prefix="/auth", tags=["auth"])
_auth_limit = Depends(rate_limit("auth", get_settings().rate_limit_auth_per_minute))


def _client(request: Request) -> tuple[str | None, str | None]:
    return request.headers.get("user-agent"), request.client.host if request.client else None


async def _auth_response(db: DB, user, tokens: TokenPair) -> AuthResponse:  # noqa: ANN001
    ws = await workspaces.list_for_user(db, user)
    return AuthResponse(
        user=UserOut.model_validate(user),
        workspaces=[WorkspaceSummary(id=w.id, name=w.name, slug=w.slug, plan=w.plan, role=w.role) for w in ws],
        tokens=tokens,
    )


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED, dependencies=[_auth_limit])
async def register(body: RegisterRequest, request: Request, db: DB) -> AuthResponse:
    user = await auth.register(db, email=body.email, password=body.password, full_name=body.full_name, workspace_name=body.workspace_name)
    ua, ip = _client(request)
    tokens, _ = await auth.issue_tokens(db, user, user_agent=ua, ip=ip)
    await db.commit()
    return await _auth_response(db, user, tokens)


@router.post("/login", response_model=AuthResponse, dependencies=[_auth_limit])
async def login(body: LoginRequest, request: Request, db: DB) -> AuthResponse:
    user = await auth.authenticate(db, body.email, body.password)
    ua, ip = _client(request)
    tokens, _ = await auth.issue_tokens(db, user, user_agent=ua, ip=ip)
    await db.commit()
    return await _auth_response(db, user, tokens)


@router.post("/refresh", response_model=TokenPair, dependencies=[_auth_limit])
async def refresh(body: RefreshRequest, request: Request, db: DB) -> TokenPair:
    ua, ip = _client(request)
    _, tokens = await auth.rotate_refresh_token(db, body.refresh_token, user_agent=ua, ip=ip)
    return tokens


@router.post("/logout", response_model=Message)
async def logout(body: LogoutRequest, user: CurrentUser, db: DB) -> Message:
    await auth.logout(db, body.refresh_token, user)
    return Message(message="Signed out")


@router.post("/password-reset/request", response_model=Message, status_code=status.HTTP_202_ACCEPTED, dependencies=[_auth_limit])
async def password_reset_request(body: PasswordResetRequest, db: DB) -> Message:
    await auth.request_password_reset(db, body.email)
    return Message(message="If an account exists for that email, a reset link has been sent.")


@router.post("/password-reset/confirm", response_model=Message, dependencies=[_auth_limit])
async def password_reset_confirm(body: PasswordResetConfirm, db: DB) -> Message:
    await auth.confirm_password_reset(db, body.token, body.new_password)
    return Message(message="Password updated. Please sign in again.")
