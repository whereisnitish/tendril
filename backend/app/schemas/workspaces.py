from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import EmailStr, Field

from app.db.enums import Role
from app.schemas.common import CamelModel


class WorkspaceOut(CamelModel):
    id: uuid.UUID
    name: str
    slug: str
    plan: str
    role: Role
    created_at: datetime


class WorkspaceCreate(CamelModel):
    name: str = Field(min_length=1, max_length=120)


class WorkspaceUpdate(CamelModel):
    name: str | None = Field(None, min_length=1, max_length=120)
    slug: str | None = Field(None, min_length=2, max_length=48, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


class MemberOut(CamelModel):
    id: uuid.UUID
    user_id: uuid.UUID
    email: str
    full_name: str
    role: Role
    joined_at: datetime
    last_active_at: datetime | None


class InvitationOut(CamelModel):
    id: uuid.UUID
    email: str
    role: Role
    expires_at: datetime
    created_at: datetime


class InviteRequest(CamelModel):
    email: EmailStr
    role: Role = Role.MEMBER


class InviteResult(CamelModel):
    #: "added" when the user already had an account, otherwise "invited".
    status: str
    member: MemberOut | None = None
    invitation: InvitationOut | None = None


class RoleUpdate(CamelModel):
    role: Role


class ProfileUpdate(CamelModel):
    full_name: str | None = Field(None, min_length=1, max_length=120)
    avatar_url: str | None = Field(None, max_length=500, pattern=r"^https://")
    #: Personal switch for notification emails.
    email_notifications: bool | None = None
