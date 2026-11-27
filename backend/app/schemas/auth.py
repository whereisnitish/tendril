from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import EmailStr, Field, field_validator

from app.db.enums import Role
from app.schemas.common import CamelModel


def _check_password(v: str) -> str:
    if len(v) < 10:
        raise ValueError("Password must be at least 10 characters")
    if v.lower() == v or v.upper() == v or not any(c.isdigit() for c in v):
        raise ValueError("Password must mix upper- and lowercase letters and include a digit")
    return v


class RegisterRequest(CamelModel):
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)
    full_name: str = Field(min_length=1, max_length=120)
    workspace_name: str | None = Field(None, max_length=120)

    _pw = field_validator("password")(_check_password)


class LoginRequest(CamelModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class RefreshRequest(CamelModel):
    refresh_token: str = Field(min_length=20, max_length=200)


class LogoutRequest(CamelModel):
    refresh_token: str = Field(min_length=20, max_length=200)


class PasswordResetRequest(CamelModel):
    email: EmailStr


class PasswordResetConfirm(CamelModel):
    token: str = Field(min_length=20, max_length=200)
    new_password: str = Field(min_length=10, max_length=128)

    _pw = field_validator("new_password")(_check_password)


class ChangePasswordRequest(CamelModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=10, max_length=128)

    _pw = field_validator("new_password")(_check_password)


class UserOut(CamelModel):
    id: uuid.UUID
    email: str
    full_name: str
    avatar_url: str | None
    created_at: datetime
    last_login_at: datetime | None


class WorkspaceSummary(CamelModel):
    id: uuid.UUID
    name: str
    slug: str
    plan: str
    role: Role


class TokenPair(CamelModel):
    access_token: str
    access_token_expires_at: datetime
    refresh_token: str
    refresh_token_expires_at: datetime
    token_type: str = "bearer"


class AuthResponse(CamelModel):
    user: UserOut
    workspaces: list[WorkspaceSummary]
    tokens: TokenPair
