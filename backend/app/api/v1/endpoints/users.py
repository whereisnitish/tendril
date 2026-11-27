from __future__ import annotations

from fastapi import APIRouter

from app.api.deps import DB, CurrentUser
from app.schemas.auth import ChangePasswordRequest, UserOut
from app.schemas.common import Message
from app.schemas.workspaces import ProfileUpdate
from app.services.auth import service as auth

router = APIRouter(prefix="/users", tags=["users"])


@router.get("/me", response_model=UserOut)
async def me(user: CurrentUser) -> UserOut:
    return UserOut.model_validate(user)


@router.patch("/me", response_model=UserOut)
async def update_me(body: ProfileUpdate, user: CurrentUser, db: DB) -> UserOut:
    if body.full_name is not None:
        user.full_name = body.full_name.strip()
    if "avatar_url" in body.model_fields_set:
        user.avatar_url = body.avatar_url
    await db.commit()
    return UserOut.model_validate(user)


@router.post("/me/password", response_model=Message)
async def change_password(body: ChangePasswordRequest, user: CurrentUser, db: DB) -> Message:
    await auth.change_password(db, user, body.current_password, body.new_password)
    return Message(message="Password changed. Other sessions were signed out.")
