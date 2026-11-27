from __future__ import annotations

import uuid

from fastapi import APIRouter, status

from app.api.deps import DB, Ctx, CurrentUser, resolve_workspace
from app.schemas.workspaces import (
    InvitationOut,
    InviteRequest,
    InviteResult,
    MemberOut,
    RoleUpdate,
    WorkspaceCreate,
    WorkspaceOut,
    WorkspaceUpdate,
)
from app.services.workspaces import service

router = APIRouter(prefix="/workspaces", tags=["workspaces"])


@router.get("", response_model=list[WorkspaceOut])
async def list_workspaces(user: CurrentUser, db: DB) -> list[WorkspaceOut]:
    return await service.list_for_user(db, user)


@router.post("", response_model=WorkspaceOut, status_code=status.HTTP_201_CREATED)
async def create_workspace(body: WorkspaceCreate, user: CurrentUser, db: DB) -> WorkspaceOut:
    return await service.create(db, user, body.name)


@router.patch("/{workspace_id}", response_model=WorkspaceOut)
async def update_workspace(workspace_id: uuid.UUID, body: WorkspaceUpdate, user: CurrentUser, db: DB) -> WorkspaceOut:
    ctx = await resolve_workspace(db, user, workspace_id)
    return await service.update(db, ctx, name=body.name, slug=body.slug)


@router.delete("/{workspace_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_workspace(workspace_id: uuid.UUID, user: CurrentUser, db: DB) -> None:
    ctx = await resolve_workspace(db, user, workspace_id)
    await service.delete(db, ctx)


# Members of the *current* workspace (selected with X-Workspace-Id).


@router.get("/current/members", response_model=list[MemberOut])
async def list_members(ctx: Ctx, db: DB) -> list[MemberOut]:
    return await service.list_members(db, ctx)


@router.post("/current/members", response_model=InviteResult, status_code=status.HTTP_201_CREATED)
async def invite_member(body: InviteRequest, ctx: Ctx, db: DB) -> InviteResult:
    return await service.invite(db, ctx, body.email, body.role)


@router.patch("/current/members/{member_id}", response_model=MemberOut)
async def update_member(member_id: uuid.UUID, body: RoleUpdate, ctx: Ctx, db: DB) -> MemberOut:
    return await service.update_member_role(db, ctx, member_id, body.role)


@router.delete("/current/members/{member_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_member(member_id: uuid.UUID, ctx: Ctx, db: DB) -> None:
    await service.remove_member(db, ctx, member_id)


@router.get("/current/invitations", response_model=list[InvitationOut])
async def list_invitations(ctx: Ctx, db: DB) -> list[InvitationOut]:
    return await service.list_invitations(db, ctx)


@router.delete("/current/invitations/{invitation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_invitation(invitation_id: uuid.UUID, ctx: Ctx, db: DB) -> None:
    await service.revoke_invitation(db, ctx, invitation_id)
