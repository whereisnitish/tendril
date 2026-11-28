"""Registration, login, token rotation, logout and password reset."""

from __future__ import annotations

import re
import secrets
import uuid
from datetime import timedelta

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import AuthenticationError, ConflictError, ValidationFailedError
from app.core.security import (
    create_access_token,
    generate_opaque_token,
    hash_password,
    hash_token,
    now_utc,
    password_needs_rehash,
    verify_password,
)
from app.db.enums import Role
from app.db.models import PasswordResetToken, RefreshToken, User, Workspace, WorkspaceInvitation, WorkspaceMember
from app.schemas.auth import TokenPair
from app.services.mail import send_email


def slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return slug[:48] or "workspace"


async def unique_slug(db: AsyncSession, base: str) -> str:
    slug = slugify(base)
    for _ in range(10):
        exists = await db.scalar(select(func.count()).select_from(Workspace).where(Workspace.slug == slug))
        if not exists:
            return slug
        slug = f"{slugify(base)}-{secrets.token_hex(3)}"
    raise ConflictError("Could not allocate a unique workspace slug")


async def get_user_by_email(db: AsyncSession, email: str) -> User | None:
    return await db.scalar(select(User).where(func.lower(User.email) == email.lower()))


async def register(db: AsyncSession, *, email: str, password: str, full_name: str, workspace_name: str | None) -> User:
    if await get_user_by_email(db, email):
        raise ConflictError("An account with this email already exists", code="email_taken")
    return await create_account(db, email=email, password_hash=hash_password(password), full_name=full_name, workspace_name=workspace_name)


async def create_account(db: AsyncSession, *, email: str, password_hash: str | None, full_name: str, workspace_name: str | None) -> User:
    """New user with their own workspace; pending invitations to the email are accepted.

    `password_hash` is None for accounts created through single sign-on.
    """
    user = User(email=email.lower(), password_hash=password_hash, full_name=full_name.strip())
    db.add(user)
    await db.flush()

    ws_name = (workspace_name or f"{full_name.split()[0]}'s workspace").strip()
    workspace = Workspace(name=ws_name, slug=await unique_slug(db, ws_name), created_by_id=user.id)
    db.add(workspace)
    await db.flush()
    db.add(WorkspaceMember(workspace_id=workspace.id, user_id=user.id, role=Role.OWNER))

    # Accept any pending invitations addressed to this email.
    invites = (
        await db.scalars(
            select(WorkspaceInvitation).where(
                func.lower(WorkspaceInvitation.email) == email.lower(),
                WorkspaceInvitation.accepted_at.is_(None),
                WorkspaceInvitation.revoked_at.is_(None),
                WorkspaceInvitation.expires_at > now_utc(),
            )
        )
    ).all()
    for inv in invites:
        db.add(WorkspaceMember(workspace_id=inv.workspace_id, user_id=user.id, role=inv.role))
        inv.accepted_at = now_utc()
    await db.commit()
    return user


async def authenticate(db: AsyncSession, email: str, password: str) -> User:
    user = await get_user_by_email(db, email)
    # verify_password runs a full Argon2 check even when the user is missing.
    if not verify_password(password, user.password_hash if user else None) or user is None:
        raise AuthenticationError("Invalid email or password", code="invalid_credentials")
    if not user.is_active:
        raise AuthenticationError("This account is disabled", code="account_disabled")
    if user.password_hash and password_needs_rehash(user.password_hash):
        user.password_hash = hash_password(password)
    user.last_login_at = now_utc()
    return user


async def issue_tokens(
    db: AsyncSession, user: User, *, family_id: uuid.UUID | None = None, user_agent: str | None = None, ip: str | None = None
) -> tuple[TokenPair, RefreshToken]:
    settings = get_settings()
    access, access_exp = create_access_token(user.id)
    raw_refresh = generate_opaque_token()
    refresh_exp = now_utc() + timedelta(days=settings.refresh_token_ttl_days)
    record = RefreshToken(
        user_id=user.id,
        family_id=family_id or uuid.uuid4(),
        token_hash=hash_token(raw_refresh),
        expires_at=refresh_exp,
        user_agent=(user_agent or "")[:300] or None,
        ip_address=ip,
    )
    db.add(record)
    await db.flush()
    return TokenPair(access_token=access, access_token_expires_at=access_exp, refresh_token=raw_refresh, refresh_token_expires_at=refresh_exp), record


async def _revoke_family(db: AsyncSession, family_id: uuid.UUID) -> None:
    await db.execute(
        update(RefreshToken).where(RefreshToken.family_id == family_id, RefreshToken.revoked_at.is_(None)).values(revoked_at=now_utc())
    )


async def rotate_refresh_token(db: AsyncSession, raw_token: str, *, user_agent: str | None, ip: str | None) -> tuple[User, TokenPair]:
    record = await db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw_token)).with_for_update())
    if record is None:
        raise AuthenticationError("Invalid refresh token", code="invalid_token")
    if record.revoked_at is not None:
        grace = timedelta(seconds=get_settings().refresh_token_reuse_grace_seconds)
        family_alive = await db.scalar(
            select(func.count()).select_from(RefreshToken).where(RefreshToken.family_id == record.family_id, RefreshToken.revoked_at.is_(None))
        )
        # Concurrent refresh (e.g. two tabs): the token was *rotated* moments ago
        # and the session wasn't logged out, so issue another pair in the family.
        if record.replaced_by_id is not None and family_alive and now_utc() - record.revoked_at <= grace:
            user = await db.get(User, record.user_id)
            if user is None or not user.is_active:
                raise AuthenticationError("Account not found or disabled", code="invalid_token")
            pair, _ = await issue_tokens(db, user, family_id=record.family_id, user_agent=user_agent, ip=ip)
            await db.commit()
            return user, pair
        # Otherwise a rotated token was presented again: assume theft and kill the family.
        await _revoke_family(db, record.family_id)
        await db.commit()
        raise AuthenticationError("Refresh token reuse detected; please sign in again", code="token_reused")
    if record.expires_at <= now_utc():
        raise AuthenticationError("Refresh token expired", code="token_expired")
    user = await db.get(User, record.user_id)
    if user is None or not user.is_active:
        raise AuthenticationError("Account not found or disabled", code="invalid_token")

    pair, new_record = await issue_tokens(db, user, family_id=record.family_id, user_agent=user_agent, ip=ip)
    record.revoked_at = now_utc()
    record.replaced_by_id = new_record.id
    await db.commit()
    return user, pair


async def logout(db: AsyncSession, raw_token: str, user: User) -> None:
    record = await db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw_token)))
    if record is not None and record.user_id == user.id:
        await _revoke_family(db, record.family_id)
        await db.commit()


async def revoke_all_sessions(db: AsyncSession, user_id: uuid.UUID) -> None:
    await db.execute(update(RefreshToken).where(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None)).values(revoked_at=now_utc()))


async def request_password_reset(db: AsyncSession, email: str) -> None:
    """Always succeeds from the caller's point of view (no account enumeration)."""
    user = await get_user_by_email(db, email)
    if user is None or not user.is_active:
        return
    raw = generate_opaque_token()
    db.add(
        PasswordResetToken(
            user_id=user.id,
            token_hash=hash_token(raw),
            expires_at=now_utc() + timedelta(minutes=get_settings().password_reset_ttl_minutes),
        )
    )
    await db.commit()
    link = f"{get_settings().public_app_url.rstrip('/')}/reset-password?token={raw}"
    await send_email(user.email, "Reset your password", f"Use this link to reset your password (valid for 30 minutes):\n\n{link}\n")


async def confirm_password_reset(db: AsyncSession, raw_token: str, new_password: str) -> None:
    record = await db.scalar(select(PasswordResetToken).where(PasswordResetToken.token_hash == hash_token(raw_token)).with_for_update())
    if record is None or record.used_at is not None or record.expires_at <= now_utc():
        raise ValidationFailedError("This reset link is invalid or has expired", code="invalid_reset_token")
    user = await db.get(User, record.user_id)
    if user is None:
        raise ValidationFailedError("This reset link is invalid or has expired", code="invalid_reset_token")
    user.password_hash = hash_password(new_password)
    record.used_at = now_utc()
    await revoke_all_sessions(db, user.id)
    await db.commit()


async def change_password(db: AsyncSession, user: User, current: str | None, new: str) -> None:
    """Change the password. Accounts created through single sign-on can set a first one without `current`."""
    if user.password_hash is not None and not verify_password(current or "", user.password_hash):
        raise AuthenticationError("Current password is incorrect", code="invalid_credentials")
    user.password_hash = hash_password(new)
    await revoke_all_sessions(db, user.id)
    await db.commit()
