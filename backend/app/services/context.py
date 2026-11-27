"""The tenant context every service call receives."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field

from app.core.permissions import Action, ensure_permission
from app.db.enums import Role
from app.db.models import User, Workspace


@dataclass(frozen=True, slots=True)
class WorkspaceContext:
    user: User
    workspace: Workspace
    role: Role
    # Plain ids captured up front: they stay valid even if the ORM objects are
    # expired later in the request (e.g. after a commit or rollback).
    user_id: uuid.UUID = field(init=False)
    workspace_id: uuid.UUID = field(init=False)

    def __post_init__(self) -> None:
        object.__setattr__(self, "user_id", self.user.id)
        object.__setattr__(self, "workspace_id", self.workspace.id)

    def require(self, action: Action) -> None:
        ensure_permission(self.role, action)
