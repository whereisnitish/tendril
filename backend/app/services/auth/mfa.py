"""Two-factor authentication: TOTP authenticator apps plus single-use recovery codes.

Sign-in with 2FA is two steps. After the password (or single sign-on) checks out,
the client gets a short-lived *challenge token* instead of session tokens, and
trades it, together with a code, for the session at `/auth/login/mfa`. A challenge
allows a few attempts and can be completed only once.
"""

from __future__ import annotations

import hashlib
import secrets
from typing import Literal

from redis.asyncio import Redis
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import totp
from app.core.config import get_settings
from app.core.encryption import decrypt_secret, encrypt_secret
from app.core.exceptions import AuthenticationError, ConflictError, RateLimitedError, ValidationFailedError
from app.core.security import create_scoped_token, decode_token, now_utc, verify_password
from app.db.models import User, UserRecoveryCode

RECOVERY_CODE_COUNT = 10
_RECOVERY_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"  # no 0/o, 1/l/i
SETUP_TTL_SECONDS = 600
MAX_CHALLENGE_ATTEMPTS = 5
CHALLENGE_TOKEN_TYPE = "mfa_challenge"

Method = Literal["totp", "recovery_code"]


def _setup_key(user: User) -> str:
    return f"mfa:setup:{user.id}"


def _normalise_recovery(code: str) -> str:
    return "".join(ch for ch in code.lower() if ch.isalnum())


def _hash_recovery(code: str) -> str:
    return hashlib.sha256(_normalise_recovery(code).encode()).hexdigest()


def _new_recovery_code() -> str:
    raw = "".join(secrets.choice(_RECOVERY_ALPHABET) for _ in range(10))
    return f"{raw[:5]}-{raw[5:]}"


def is_enabled(user: User) -> bool:
    return user.mfa_enabled


# ----------------------------------------------------------------- setup


async def start_setup(redis: Redis, user: User) -> tuple[str, str]:
    """New secret for the user to scan. Nothing changes until `enable` confirms a code."""
    if is_enabled(user):
        raise ConflictError("Two-factor authentication is already on", code="mfa_already_enabled")
    secret = totp.generate_secret()
    await redis.set(_setup_key(user), encrypt_secret(secret), ex=SETUP_TTL_SECONDS)
    return secret, totp.provisioning_uri(secret, user.email, get_settings().mfa_issuer)


async def _replace_recovery_codes(db: AsyncSession, user: User) -> list[str]:
    await db.execute(delete(UserRecoveryCode).where(UserRecoveryCode.user_id == user.id))
    codes = [_new_recovery_code() for _ in range(RECOVERY_CODE_COUNT)]
    db.add_all(UserRecoveryCode(user_id=user.id, code_hash=_hash_recovery(c)) for c in codes)
    return codes


async def enable(db: AsyncSession, redis: Redis, user: User, code: str) -> list[str]:
    """Confirm the pending secret with a code from the app. Returns the recovery codes (shown once)."""
    if is_enabled(user):
        raise ConflictError("Two-factor authentication is already on", code="mfa_already_enabled")
    pending = await redis.get(_setup_key(user))
    if pending is None:
        raise ValidationFailedError("Setup expired. Start again to get a new QR code.", code="mfa_setup_expired")
    secret = decrypt_secret(pending if isinstance(pending, str) else pending.decode())
    step = totp.match_step(secret, code)
    if step is None:
        raise ValidationFailedError("That code isn't right. Check the time on your phone and try the newest code.", code="invalid_mfa_code")
    user.mfa_secret_encrypted = encrypt_secret(secret)
    user.mfa_enabled_at = now_utc()
    user.mfa_last_step = step
    codes = await _replace_recovery_codes(db, user)
    await db.commit()
    await redis.delete(_setup_key(user))
    return codes


# ----------------------------------------------------------------- verification


async def verify_code(db: AsyncSession, user: User, code: str) -> Method:
    """Check an authenticator code or a recovery code. Consumes it on success (no replays)."""
    if not is_enabled(user):
        raise ValidationFailedError("Two-factor authentication isn't on", code="mfa_not_enabled")
    cleaned = code.strip()
    compact = cleaned.replace(" ", "")
    if compact.isdigit() and len(compact) == totp.DIGITS:
        step = totp.match_step(decrypt_secret(user.mfa_secret_encrypted or ""), cleaned)
        if step is not None and (user.mfa_last_step is None or step > user.mfa_last_step):
            user.mfa_last_step = step
            await db.flush()
            return "totp"
    else:
        record = await db.scalar(
            select(UserRecoveryCode)
            .where(UserRecoveryCode.user_id == user.id, UserRecoveryCode.code_hash == _hash_recovery(cleaned), UserRecoveryCode.used_at.is_(None))
            .with_for_update()
        )
        if record is not None:
            record.used_at = now_utc()
            await db.flush()
            return "recovery_code"
    raise AuthenticationError("That code isn't right. Try the newest code from your app, or a recovery code.", code="invalid_mfa_code")


async def remaining_recovery_codes(db: AsyncSession, user: User) -> int:
    rows = await db.scalars(select(UserRecoveryCode.id).where(UserRecoveryCode.user_id == user.id, UserRecoveryCode.used_at.is_(None)))
    return len(rows.all())


async def regenerate_recovery_codes(db: AsyncSession, user: User, code: str) -> list[str]:
    await verify_code(db, user, code)
    codes = await _replace_recovery_codes(db, user)
    await db.commit()
    return codes


async def disable(db: AsyncSession, user: User, *, password: str | None, code: str) -> None:
    """Turn 2FA off. Needs a current code, plus the password when the account has one."""
    if user.password_hash is not None and not verify_password(password or "", user.password_hash):
        raise AuthenticationError("Your password is incorrect", code="invalid_credentials")
    await verify_code(db, user, code)
    user.mfa_secret_encrypted = None
    user.mfa_enabled_at = None
    user.mfa_last_step = None
    await db.execute(delete(UserRecoveryCode).where(UserRecoveryCode.user_id == user.id))
    await db.commit()


# ----------------------------------------------------------------- sign-in challenge


def create_challenge(user: User) -> str:
    return create_scoped_token(str(user.id), CHALLENGE_TOKEN_TYPE, get_settings().mfa_challenge_ttl_seconds, {})


async def complete_challenge(db: AsyncSession, redis: Redis, token: str, code: str) -> User:
    """Second sign-in step. Returns the user once the code checks out."""
    payload = decode_token(token, CHALLENGE_TOKEN_TYPE)
    jti = payload.get("jti", "")
    ttl = get_settings().mfa_challenge_ttl_seconds
    if await redis.exists(f"mfa:done:{jti}"):
        raise AuthenticationError("This sign-in attempt was already completed. Sign in again.", code="invalid_token")
    attempts = await redis.incr(f"mfa:attempts:{jti}")
    if attempts == 1:
        await redis.expire(f"mfa:attempts:{jti}", ttl)
    if attempts > MAX_CHALLENGE_ATTEMPTS:
        raise RateLimitedError("Too many wrong codes. Sign in again to get a new attempt.", code="mfa_too_many_attempts")

    from app.api.deps import load_active_user  # local import: deps imports services

    user = await load_active_user(db, payload["sub"])
    await verify_code(db, user, code)
    # Single use: a second request with the same challenge fails above.
    if not await redis.set(f"mfa:done:{jti}", "1", ex=ttl, nx=True):
        raise AuthenticationError("This sign-in attempt was already completed. Sign in again.", code="invalid_token")
    user.last_login_at = now_utc()
    return user
