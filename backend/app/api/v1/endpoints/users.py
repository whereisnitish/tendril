from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, status

from app.api.deps import DB, CurrentUser, RedisDep, rate_limit
from app.core.config import get_settings
from app.schemas.auth import (
    ChangePasswordRequest,
    IdentityOut,
    MfaCodeRequest,
    MfaDisableRequest,
    MfaSetupOut,
    MfaStatusOut,
    RecoveryCodesOut,
    UserOut,
)
from app.schemas.common import Message
from app.schemas.workspaces import ProfileUpdate
from app.services.auth import mfa, sso
from app.services.auth import service as auth

router = APIRouter(prefix="/users", tags=["users"])
# Code checks can be brute-forced, so they share the strict auth limit.
_code_limit = Depends(rate_limit("auth", get_settings().rate_limit_auth_per_minute))


@router.get("/me", response_model=UserOut)
async def me(user: CurrentUser) -> UserOut:
    return UserOut.model_validate(user)


@router.patch("/me", response_model=UserOut)
async def update_me(body: ProfileUpdate, user: CurrentUser, db: DB) -> UserOut:
    if body.full_name is not None:
        user.full_name = body.full_name.strip()
    if "avatar_url" in body.model_fields_set:
        user.avatar_url = body.avatar_url
    if body.email_notifications is not None:
        user.email_notifications = body.email_notifications
    await db.commit()
    return UserOut.model_validate(user)


@router.post("/me/password", response_model=Message)
async def change_password(body: ChangePasswordRequest, user: CurrentUser, db: DB) -> Message:
    had_password = user.password_hash is not None
    await auth.change_password(db, user, body.current_password, body.new_password)
    return Message(message="Password changed. Other sessions were signed out." if had_password else "Password set. Other sessions were signed out.")


# ----------------------------------------------------------------- two-factor authentication


@router.get("/me/mfa", response_model=MfaStatusOut)
async def mfa_status(user: CurrentUser, db: DB) -> MfaStatusOut:
    enabled = mfa.is_enabled(user)
    remaining = await mfa.remaining_recovery_codes(db, user) if enabled else 0
    return MfaStatusOut(enabled=enabled, enabled_at=user.mfa_enabled_at, recovery_codes_remaining=remaining)


@router.post("/me/mfa/setup", response_model=MfaSetupOut)
async def mfa_setup(user: CurrentUser, redis: RedisDep) -> MfaSetupOut:
    """New secret and otpauth:// URI (show it as a QR code). Confirm with `/me/mfa/enable` within 10 minutes."""
    secret, uri = await mfa.start_setup(redis, user)
    return MfaSetupOut(secret=secret, otpauth_uri=uri)


@router.post("/me/mfa/enable", response_model=RecoveryCodesOut, dependencies=[_code_limit])
async def mfa_enable(body: MfaCodeRequest, user: CurrentUser, db: DB, redis: RedisDep) -> RecoveryCodesOut:
    """Turn on 2FA with a code from the app. The recovery codes appear only in this response."""
    return RecoveryCodesOut(recovery_codes=await mfa.enable(db, redis, user, body.code))


@router.post("/me/mfa/recovery-codes", response_model=RecoveryCodesOut, dependencies=[_code_limit])
async def mfa_recovery_codes(body: MfaCodeRequest, user: CurrentUser, db: DB) -> RecoveryCodesOut:
    """Replace all recovery codes (the old ones stop working)."""
    return RecoveryCodesOut(recovery_codes=await mfa.regenerate_recovery_codes(db, user, body.code))


@router.post("/me/mfa/disable", response_model=Message, dependencies=[_code_limit])
async def mfa_disable(body: MfaDisableRequest, user: CurrentUser, db: DB) -> Message:
    await mfa.disable(db, user, password=body.password, code=body.code)
    return Message(message="Two-factor authentication is off.")


# ----------------------------------------------------------------- connected accounts (single sign-on)

_PROVIDER_NAMES = {"google": "Google", "github": "GitHub"}


@router.get("/me/identities", response_model=list[IdentityOut])
async def identities(user: CurrentUser, db: DB) -> list[IdentityOut]:
    names = _PROVIDER_NAMES | {p.id: p.name for p in sso.providers().values()}
    return [
        IdentityOut(
            id=i.id,
            provider=i.provider,
            provider_name=names.get(i.provider, i.provider),
            email=i.email,
            created_at=i.created_at,
            last_used_at=i.last_used_at,
        )
        for i in await sso.list_identities(db, user)
    ]


@router.delete("/me/identities/{identity_id}", status_code=status.HTTP_204_NO_CONTENT)
async def unlink_identity(identity_id: uuid.UUID, user: CurrentUser, db: DB) -> None:
    await sso.unlink(db, user, identity_id)
