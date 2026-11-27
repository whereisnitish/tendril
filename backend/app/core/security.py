"""Password hashing (Argon2id), JWT access tokens and opaque token helpers."""

from __future__ import annotations

import hashlib
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

from app.core.config import get_settings
from app.core.exceptions import AuthenticationError

_hasher = PasswordHasher()  # Argon2id with library defaults (RFC 9106 low-memory profile)

# Hash of a random password, used to equalise timing when the user doesn't exist.
_DUMMY_HASH = _hasher.hash(secrets.token_urlsafe(16))


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    try:
        return _hasher.verify(password_hash or _DUMMY_HASH, password) and password_hash is not None
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def password_needs_rehash(password_hash: str) -> bool:
    return _hasher.check_needs_rehash(password_hash)


def now_utc() -> datetime:
    return datetime.now(UTC)


def create_access_token(user_id: uuid.UUID, *, extra: dict[str, Any] | None = None) -> tuple[str, datetime]:
    settings = get_settings()
    expires = now_utc() + timedelta(minutes=settings.access_token_ttl_minutes)
    payload = {"sub": str(user_id), "type": "access", "jti": uuid.uuid4().hex, "iat": now_utc(), "exp": expires, **(extra or {})}
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm), expires


def create_scoped_token(subject: str, token_type: str, ttl_seconds: int, claims: dict[str, Any]) -> str:
    """Short-lived purpose-bound token (e.g. live view, artifact URL)."""
    settings = get_settings()
    payload = {"sub": subject, "type": token_type, "jti": uuid.uuid4().hex, "iat": now_utc(), "exp": now_utc() + timedelta(seconds=ttl_seconds), **claims}
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_token(token: str, expected_type: str) -> dict[str, Any]:
    settings = get_settings()
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_algorithm], options={"require": ["exp", "sub", "type"]})
    except jwt.ExpiredSignatureError as exc:
        raise AuthenticationError("Token has expired", code="token_expired") from exc
    except jwt.PyJWTError as exc:
        raise AuthenticationError("Invalid token", code="invalid_token") from exc
    if payload.get("type") != expected_type:
        raise AuthenticationError("Invalid token type", code="invalid_token")
    return payload


def generate_opaque_token() -> str:
    return secrets.token_urlsafe(48)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()
