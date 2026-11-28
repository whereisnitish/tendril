"""Single sign-on: Google and generic OpenID Connect (authorization code + PKCE), and GitHub (OAuth).

Flow (the web app's server is the OAuth client's front end):
1. `authorize()` stores {provider, PKCE verifier, nonce} under a random `state` in Redis
   and returns the provider's authorization URL. The web app also pins `state` in an
   httpOnly cookie so the callback must come back to the same browser.
2. The provider redirects to `{PUBLIC_APP_URL}/api/auth/sso/{provider}/callback`; the web
   app forwards `code` + `state` here. `complete()` consumes the state (single use),
   exchanges the code, and returns a verified identity.
3. `sign_in()` maps the identity to a user: by (provider, subject); else by a
   *verified* email; else creates an account when SSO_ALLOW_SIGNUP is on.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import secrets
import time
from dataclasses import dataclass
from functools import lru_cache
from typing import Any, Literal
from urllib.parse import urlencode

import httpx
import jwt
from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import AuthenticationError, NotFoundError, ProviderError, ValidationFailedError
from app.core.security import now_utc
from app.db.models import User, UserIdentity

STATE_TTL_SECONDS = 600
GOOGLE_ISSUER = "https://accounts.google.com"
_ID_TOKEN_ALGORITHMS = ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512"]


@dataclass(frozen=True)
class Provider:
    id: str
    name: str
    kind: Literal["oidc", "github"]
    client_id: str
    client_secret: str
    issuer: str = ""
    scopes: str = "openid email profile"


@dataclass(frozen=True)
class ExternalIdentity:
    provider: str
    subject: str
    email: str | None
    email_verified: bool
    name: str | None
    avatar_url: str | None


def providers() -> dict[str, Provider]:
    """Providers turned on by configuration, in display order."""
    s = get_settings()
    out: dict[str, Provider] = {}
    if s.google_client_id and s.google_client_secret:
        out["google"] = Provider("google", "Google", "oidc", s.google_client_id, s.google_client_secret, GOOGLE_ISSUER)
    if s.github_client_id and s.github_client_secret:
        out["github"] = Provider("github", "GitHub", "github", s.github_client_id, s.github_client_secret, scopes="read:user user:email")
    if s.oidc_issuer and s.oidc_client_id and s.oidc_client_secret:
        out["oidc"] = Provider("oidc", s.oidc_display_name, "oidc", s.oidc_client_id, s.oidc_client_secret, s.oidc_issuer.rstrip("/"), s.oidc_scopes)
    return out


def get_provider(provider_id: str) -> Provider:
    provider = providers().get(provider_id)
    if provider is None:
        raise NotFoundError("This sign-in method isn't enabled", code="sso_provider_not_found")
    return provider


def redirect_uri(provider_id: str) -> str:
    return f"{get_settings().public_app_url.rstrip('/')}/api/auth/sso/{provider_id}/callback"


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


# ----------------------------------------------------------------- OIDC discovery

_discovery_cache: dict[str, tuple[float, dict[str, Any]]] = {}


async def discover(issuer: str) -> dict[str, Any]:
    cached = _discovery_cache.get(issuer)
    if cached and time.monotonic() - cached[0] < 3600:
        return cached[1]
    async with httpx.AsyncClient(timeout=10) as client:
        res = await client.get(f"{issuer}/.well-known/openid-configuration")
    if res.status_code != 200:
        raise ProviderError("The sign-in provider's configuration couldn't be loaded", code="sso_provider_unavailable")
    doc = res.json()
    for key in ("authorization_endpoint", "token_endpoint", "jwks_uri", "issuer"):
        if not doc.get(key):
            raise ProviderError("The sign-in provider's configuration is incomplete", code="sso_provider_unavailable")
    _discovery_cache[issuer] = (time.monotonic(), doc)
    return doc


@lru_cache(maxsize=8)
def _jwks_client(jwks_uri: str) -> jwt.PyJWKClient:
    return jwt.PyJWKClient(jwks_uri, cache_keys=True, lifespan=3600, timeout=10)


def validate_id_token(provider: Provider, discovery: dict[str, Any], id_token: str, nonce: str, jwks: jwt.PyJWKClient | None = None) -> dict[str, Any]:
    """Verify signature (provider's JWKS), issuer, audience, expiry and nonce. Blocking (JWKS fetch)."""
    try:
        key = (jwks or _jwks_client(discovery["jwks_uri"])).get_signing_key_from_jwt(id_token).key
        issuers = [discovery["issuer"]]
        if provider.id == "google":
            issuers.append("accounts.google.com")  # Google uses both forms
        claims = jwt.decode(
            id_token,
            key,
            algorithms=_ID_TOKEN_ALGORITHMS,
            audience=provider.client_id,
            issuer=issuers,
            options={"require": ["exp", "iat", "sub", "iss", "aud"]},
            leeway=60,
        )
    except jwt.PyJWTError as exc:
        raise AuthenticationError("The sign-in response couldn't be verified", code="sso_invalid_token") from exc
    if not secrets.compare_digest(str(claims.get("nonce", "")), nonce):
        raise AuthenticationError("The sign-in response couldn't be verified", code="sso_invalid_token")
    return claims


def _truthy(value: Any) -> bool:
    return value is True or (isinstance(value, str) and value.lower() == "true")


# ----------------------------------------------------------------- authorize / complete


async def authorize(redis: Redis, provider_id: str) -> tuple[str, str]:
    """Returns (authorization URL, state)."""
    provider = get_provider(provider_id)
    state = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(48)
    nonce = secrets.token_urlsafe(24)
    params: dict[str, str] = {
        "client_id": provider.client_id,
        "redirect_uri": redirect_uri(provider.id),
        "response_type": "code",
        "scope": provider.scopes,
        "state": state,
    }
    if provider.kind == "oidc":
        endpoint = (await discover(provider.issuer))["authorization_endpoint"]
        params |= {
            "nonce": nonce,
            "code_challenge": _b64url(hashlib.sha256(verifier.encode()).digest()),
            "code_challenge_method": "S256",
        }
        if provider.id == "google":
            params["prompt"] = "select_account"
    else:
        endpoint = "https://github.com/login/oauth/authorize"
        params["allow_signup"] = "false"
    await redis.set(f"sso:state:{state}", json.dumps({"provider": provider.id, "verifier": verifier, "nonce": nonce}), ex=STATE_TTL_SECONDS)
    return f"{endpoint}?{urlencode(params)}", state


async def complete(redis: Redis, provider_id: str, code: str, state: str) -> ExternalIdentity:
    raw = await redis.getdel(f"sso:state:{state}")
    if raw is None:
        raise AuthenticationError("This sign-in link expired. Try again.", code="sso_state_invalid")
    flow = json.loads(raw)
    if flow.get("provider") != provider_id:
        raise AuthenticationError("This sign-in link expired. Try again.", code="sso_state_invalid")
    return await fetch_identity(get_provider(provider_id), code, flow["verifier"], flow["nonce"])


async def fetch_identity(provider: Provider, code: str, verifier: str, nonce: str) -> ExternalIdentity:
    """Exchange the code and read who signed in. (Tests replace this function.)"""
    if provider.kind == "github":
        return await _github_identity(provider, code)
    return await _oidc_identity(provider, code, verifier, nonce)


async def _oidc_identity(provider: Provider, code: str, verifier: str, nonce: str) -> ExternalIdentity:
    discovery = await discover(provider.issuer)
    form = {"grant_type": "authorization_code", "code": code, "redirect_uri": redirect_uri(provider.id), "code_verifier": verifier}
    methods = discovery.get("token_endpoint_auth_methods_supported") or ["client_secret_basic"]
    auth = None
    if "client_secret_basic" in methods:
        auth = httpx.BasicAuth(provider.client_id, provider.client_secret)
    else:
        form |= {"client_id": provider.client_id, "client_secret": provider.client_secret}
    async with httpx.AsyncClient(timeout=15) as client:
        res = await client.post(discovery["token_endpoint"], data=form, auth=auth, headers={"Accept": "application/json"})
        if res.status_code != 200:
            raise AuthenticationError("The sign-in provider rejected the request. Try again.", code="sso_exchange_failed")
        tokens = res.json()
        id_token = tokens.get("id_token")
        if not id_token:
            raise AuthenticationError("The sign-in provider didn't return an identity", code="sso_exchange_failed")
        claims = await asyncio.to_thread(validate_id_token, provider, discovery, id_token, nonce)
        if not claims.get("email") and discovery.get("userinfo_endpoint") and tokens.get("access_token"):
            info = await client.get(discovery["userinfo_endpoint"], headers={"Authorization": f"Bearer {tokens['access_token']}"})
            if info.status_code == 200 and str(info.json().get("sub")) == str(claims["sub"]):
                claims = {**info.json(), **claims}
    picture = claims.get("picture")
    return ExternalIdentity(
        provider=provider.id,
        subject=str(claims["sub"]),
        email=(claims.get("email") or None),
        email_verified=_truthy(claims.get("email_verified")),
        name=claims.get("name"),
        avatar_url=picture if isinstance(picture, str) and picture.startswith("https://") else None,
    )


async def _github_identity(provider: Provider, code: str) -> ExternalIdentity:
    async with httpx.AsyncClient(timeout=15, headers={"Accept": "application/json"}) as client:
        res = await client.post(
            "https://github.com/login/oauth/access_token",
            data={"client_id": provider.client_id, "client_secret": provider.client_secret, "code": code, "redirect_uri": redirect_uri(provider.id)},
        )
        token = res.json().get("access_token") if res.status_code == 200 else None
        if not token:
            raise AuthenticationError("GitHub rejected the request. Try again.", code="sso_exchange_failed")
        headers = {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"}
        user = await client.get("https://api.github.com/user", headers=headers)
        emails = await client.get("https://api.github.com/user/emails", headers=headers)
    if user.status_code != 200:
        raise AuthenticationError("Couldn't read your GitHub profile", code="sso_exchange_failed")
    profile = user.json()
    primary = next((e for e in (emails.json() if emails.status_code == 200 else []) if e.get("primary") and e.get("verified")), None)
    avatar = profile.get("avatar_url")
    return ExternalIdentity(
        provider=provider.id,
        subject=str(profile["id"]),
        email=primary["email"] if primary else None,
        email_verified=primary is not None,
        name=profile.get("name") or profile.get("login"),
        avatar_url=avatar if isinstance(avatar, str) and avatar.startswith("https://") else None,
    )


# ----------------------------------------------------------------- account mapping


async def sign_in(db: AsyncSession, identity: ExternalIdentity) -> User:
    """Find or create the user for an external identity. Doesn't commit tokens; commits the link."""
    from app.services.auth.service import create_account, get_user_by_email  # avoid an import cycle

    link = await db.scalar(select(UserIdentity).where(UserIdentity.provider == identity.provider, UserIdentity.subject == identity.subject))
    user: User | None = None
    if link is not None:
        user = await db.get(User, link.user_id)
    elif identity.email and identity.email_verified:
        user = await get_user_by_email(db, identity.email)
        if user is None:
            if not get_settings().sso_allow_signup:
                raise AuthenticationError("There's no account for this email. Ask an admin to invite you.", code="sso_signup_disabled")
            name = (identity.name or identity.email.split("@")[0]).strip()[:120] or "New user"
            user = await create_account(db, email=identity.email, password_hash=None, full_name=name, workspace_name=None)
        link = UserIdentity(user_id=user.id, provider=identity.provider, subject=identity.subject, email=identity.email)
        db.add(link)
    else:
        raise ValidationFailedError(
            "Your account at this provider has no verified email address, so it can't be used to sign in.", code="sso_email_unverified"
        )

    if user is None or not user.is_active:
        raise AuthenticationError("This account is disabled", code="account_disabled")
    link.last_used_at = now_utc()
    if identity.email:
        link.email = identity.email
    if not user.avatar_url and identity.avatar_url:
        user.avatar_url = identity.avatar_url[:500]
    await db.commit()
    return user


async def list_identities(db: AsyncSession, user: User) -> list[UserIdentity]:
    return list((await db.scalars(select(UserIdentity).where(UserIdentity.user_id == user.id).order_by(UserIdentity.created_at))).all())


async def unlink(db: AsyncSession, user: User, identity_id: Any) -> None:
    link = await db.scalar(select(UserIdentity).where(UserIdentity.id == identity_id, UserIdentity.user_id == user.id))
    if link is None:
        raise NotFoundError("Connected account not found")
    others = await db.scalar(select(func.count()).select_from(UserIdentity).where(UserIdentity.user_id == user.id, UserIdentity.id != link.id))
    if user.password_hash is None and not others:
        raise ValidationFailedError("Set a password first, or you won't be able to sign in.", code="last_sign_in_method")
    await db.delete(link)
    await db.commit()
