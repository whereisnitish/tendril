from __future__ import annotations

from fastapi import APIRouter, Depends, Request, status

from app.api.deps import DB, CurrentUser, RedisDep, rate_limit
from app.core.config import get_settings
from app.core.security import now_utc
from app.schemas.auth import (
    AuthResponse,
    LoginRequest,
    LogoutRequest,
    MfaChallenge,
    MfaLoginRequest,
    PasswordResetConfirm,
    PasswordResetRequest,
    RefreshRequest,
    RegisterRequest,
    SsoAuthorizeOut,
    SsoCallbackRequest,
    SsoProviderOut,
    TokenPair,
    UserOut,
    WorkspaceSummary,
)
from app.schemas.common import Message
from app.services.auth import mfa, sso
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


async def _session_or_challenge(db: DB, request: Request, user) -> AuthResponse | MfaChallenge:  # noqa: ANN001
    """Second step for accounts with two-factor authentication; otherwise a session."""
    if mfa.is_enabled(user):
        await db.commit()
        return MfaChallenge(mfa_token=mfa.create_challenge(user), user_email=user.email)
    ua, ip = _client(request)
    tokens, _ = await auth.issue_tokens(db, user, user_agent=ua, ip=ip)
    await db.commit()
    return await _auth_response(db, user, tokens)


@router.post("/login", response_model=AuthResponse | MfaChallenge, dependencies=[_auth_limit])
async def login(body: LoginRequest, request: Request, db: DB) -> AuthResponse | MfaChallenge:
    """Password sign-in. Accounts with 2FA get an `mfaToken` to complete at `/auth/login/mfa`."""
    user = await auth.authenticate(db, body.email, body.password)
    return await _session_or_challenge(db, request, user)


@router.post("/login/mfa", response_model=AuthResponse, dependencies=[_auth_limit])
async def login_mfa(body: MfaLoginRequest, request: Request, db: DB, redis: RedisDep) -> AuthResponse:
    """Second sign-in step: an authenticator code or a recovery code."""
    user = await mfa.complete_challenge(db, redis, body.mfa_token, body.code)
    ua, ip = _client(request)
    tokens, _ = await auth.issue_tokens(db, user, user_agent=ua, ip=ip)
    await db.commit()
    return await _auth_response(db, user, tokens)


@router.get("/sso/providers", response_model=list[SsoProviderOut])
async def sso_providers() -> list[SsoProviderOut]:
    """Single sign-on methods enabled on this server (empty when none are configured)."""
    return [SsoProviderOut(id=p.id, name=p.name) for p in sso.providers().values()]


@router.post("/sso/{provider}/authorize", response_model=SsoAuthorizeOut, dependencies=[_auth_limit])
async def sso_authorize(provider: str, redis: RedisDep) -> SsoAuthorizeOut:
    """Start single sign-on. The caller redirects the browser to `authorizationUrl` and keeps `state`."""
    url, state = await sso.authorize(redis, provider)
    return SsoAuthorizeOut(authorization_url=url, state=state)


@router.post("/sso/{provider}/callback", response_model=AuthResponse | MfaChallenge, dependencies=[_auth_limit])
async def sso_callback(provider: str, body: SsoCallbackRequest, request: Request, db: DB, redis: RedisDep) -> AuthResponse | MfaChallenge:
    """Finish single sign-on with the `code` and `state` the provider sent back."""
    identity = await sso.complete(redis, provider, body.code, body.state)
    user = await sso.sign_in(db, identity)
    user.last_login_at = now_utc()
    return await _session_or_challenge(db, request, user)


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
