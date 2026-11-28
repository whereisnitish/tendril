"""Turn off two-factor authentication for a user who lost their device and recovery codes.

Server admins only (needs database access). Check the person's identity first.

    docker compose exec api python scripts/disable_mfa.py person@example.com
"""

from __future__ import annotations

import asyncio
import sys

from sqlalchemy import delete

from app.db.models import UserRecoveryCode
from app.db.session import session_scope
from app.services.auth.service import get_user_by_email, revoke_all_sessions


async def main(email: str) -> int:
    async with session_scope() as db:
        user = await get_user_by_email(db, email)
        if user is None:
            print(f"No user with email {email}")
            return 1
        if user.mfa_enabled_at is None:
            print(f"Two-factor authentication is already off for {user.email}")
            return 0
        user.mfa_secret_encrypted = None
        user.mfa_enabled_at = None
        user.mfa_last_step = None
        await db.execute(delete(UserRecoveryCode).where(UserRecoveryCode.user_id == user.id))
        await revoke_all_sessions(db, user.id)
        await db.commit()
    print(f"Two-factor authentication is off for {email}. Their sessions were signed out; they can set it up again.")
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print(__doc__)
        sys.exit(2)
    sys.exit(asyncio.run(main(sys.argv[1])))
