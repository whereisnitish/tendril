"""Role-based access control.

Roles are ordered owner > admin > member. Each action names the minimum role.
Checks happen in API dependencies *and* are repeated in services that mutate
sensitive resources, so a service called from elsewhere stays safe.
"""

from __future__ import annotations

from enum import StrEnum

from app.core.exceptions import PermissionDeniedError
from app.db.enums import Role

ROLE_RANK = {Role.MEMBER: 1, Role.ADMIN: 2, Role.OWNER: 3}


class Action(StrEnum):
    VIEW = "view"  # read anything in the workspace
    MANAGE_AGENTS = "manage_agents"
    MANAGE_TASKS = "manage_tasks"
    RUN_EXECUTIONS = "run_executions"
    CONTROL_EXECUTIONS = "control_executions"
    MANAGE_WORKFLOWS = "manage_workflows"
    VIEW_CREDENTIALS = "view_credentials"  # masked metadata only
    MANAGE_CREDENTIALS = "manage_credentials"
    MANAGE_MEMBERS = "manage_members"
    MANAGE_SETTINGS = "manage_settings"
    DELETE_WORKSPACE = "delete_workspace"


MINIMUM_ROLE: dict[Action, Role] = {
    Action.VIEW: Role.MEMBER,
    Action.MANAGE_AGENTS: Role.MEMBER,
    Action.MANAGE_TASKS: Role.MEMBER,
    Action.RUN_EXECUTIONS: Role.MEMBER,
    Action.CONTROL_EXECUTIONS: Role.MEMBER,
    Action.MANAGE_WORKFLOWS: Role.MEMBER,
    Action.VIEW_CREDENTIALS: Role.MEMBER,
    Action.MANAGE_CREDENTIALS: Role.ADMIN,
    Action.MANAGE_MEMBERS: Role.ADMIN,
    Action.MANAGE_SETTINGS: Role.ADMIN,
    Action.DELETE_WORKSPACE: Role.OWNER,
}


def has_permission(role: Role, action: Action) -> bool:
    return ROLE_RANK[role] >= ROLE_RANK[MINIMUM_ROLE[action]]


def ensure_permission(role: Role, action: Action) -> None:
    if not has_permission(role, action):
        raise PermissionDeniedError(f"Your role ({role.value}) can't perform '{action.value}'")


def ensure_can_assign_role(actor: Role, target: Role) -> None:
    """Admins can manage members and admins; only owners can grant ownership."""
    if target == Role.OWNER and actor != Role.OWNER:
        raise PermissionDeniedError("Only owners can grant the owner role")
    if ROLE_RANK[actor] < ROLE_RANK[Role.ADMIN]:
        raise PermissionDeniedError("Only admins and owners can change roles")
