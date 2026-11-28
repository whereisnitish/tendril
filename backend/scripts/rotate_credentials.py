"""Re-encrypt every stored secret (LLM credentials, two-factor secrets) with the newest key.

1. Put the new Fernet key FIRST in CREDENTIAL_ENCRYPTION_KEYS, keep the old key(s) after it.
2. Restart the services, then run:  python scripts/rotate_credentials.py
3. Once it reports success, remove the old key(s) from CREDENTIAL_ENCRYPTION_KEYS.
"""

from __future__ import annotations

import asyncio

from sqlalchemy import select

from app.core.encryption import rotate_secret
from app.db.models import LLMCredential, User
from app.db.session import session_scope


async def main() -> None:
    rotated = 0
    async with session_scope() as db:
        rows = (await db.scalars(select(LLMCredential).where(LLMCredential.encrypted_secret.is_not(None)).with_for_update())).all()
        for cred in rows:
            cred.encrypted_secret = rotate_secret(cred.encrypted_secret)
            rotated += 1
        users = (await db.scalars(select(User).where(User.mfa_secret_encrypted.is_not(None)).with_for_update())).all()
        for user in users:
            user.mfa_secret_encrypted = rotate_secret(user.mfa_secret_encrypted)
        await db.commit()
    print(f"Re-encrypted {rotated} credential(s) and {len(users)} two-factor secret(s) with the newest key.")


if __name__ == "__main__":
    asyncio.run(main())
