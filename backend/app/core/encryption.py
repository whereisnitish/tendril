"""Symmetric encryption for BYOK secrets.

Uses Fernet (AES-128-CBC + HMAC-SHA256) through `MultiFernet`, so keys can be
rotated: the first key in `CREDENTIAL_ENCRYPTION_KEYS` encrypts, any listed
key decrypts. `rotate()` re-encrypts a token with the newest key.
"""

from __future__ import annotations

from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken, MultiFernet

from app.core.config import get_settings


class EncryptionConfigError(RuntimeError):
    pass


class DecryptionError(RuntimeError):
    pass


def generate_key() -> str:
    return Fernet.generate_key().decode()


@lru_cache
def _cipher() -> MultiFernet:
    keys = get_settings().credential_encryption_keys
    if not keys:
        raise EncryptionConfigError(
            "CREDENTIAL_ENCRYPTION_KEYS is not set. Generate one with `python scripts/generate_key.py`."
        )
    try:
        return MultiFernet([Fernet(k.encode()) for k in keys])
    except ValueError as exc:
        raise EncryptionConfigError("CREDENTIAL_ENCRYPTION_KEYS contains an invalid Fernet key") from exc


def encrypt_secret(plaintext: str) -> str:
    return _cipher().encrypt(plaintext.encode()).decode()


def decrypt_secret(token: str) -> str:
    try:
        return _cipher().decrypt(token.encode()).decode()
    except InvalidToken as exc:
        raise DecryptionError("Stored credential could not be decrypted with the configured keys") from exc


def rotate_secret(token: str) -> str:
    return _cipher().rotate(token.encode()).decode()


def reset_cipher_cache() -> None:
    _cipher.cache_clear()


def mask_secret(secret: str, prefix_hint: str | None = None) -> str:
    """`sk-proj-abc…xyz9` → `sk-…xyz9`. Never reveals more than 4 trailing characters."""
    secret = secret.strip()
    tail = secret[-4:] if len(secret) >= 12 else ""
    if prefix_hint and secret.startswith(prefix_hint):
        head = prefix_hint
    else:
        head = secret[:3] if len(secret) >= 12 else ""
    return f"{head}…{tail}" if tail else "••••"
