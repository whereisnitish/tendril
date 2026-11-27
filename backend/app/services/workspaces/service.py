"""Workspaces, membership and invitations."""

from __future__ import annotations

import uuid
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import ConflictError, NotFoundError, PermissionDeniedError, ValidationFailedError
from app.core.permissions import Action, ensure_can_assign_role
from app.core.security import generate_opaque_token, hash_token, now_utc
from app.db.enums import TERMINAL_EXECUTION_STATUSES, Role
from app.db.models import Execution, User, Workspace, WorkspaceInvitation, WorkspaceMember
from app.schemas.workspaces import InvitationOut, InviteResult, MemberOut, WorkspaceOut
from app.services.auth.service import get_user_by_email, unique_slug
from app.services.context import WorkspaceContext
from app.services.mail import send_email


async def list_for_user(db: AsyncSession, user: User) -> list[WorkspaceOut]:
    rows = (
        await db.execute(
            select(Workspace, WorkspaceMember.role)
            .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
            .where(WorkspaceMember.user_id == user.id)
            .order_by(WorkspaceMember.created_at)
        )
    ).all()
    return [WorkspaceOut(id=w.id, name=w.name, slug=w.slug, plan=w.plan, role=role, created_at=w.created_at) for w, role in rows]


async def create(db: AsyncSession, user: User, name: str) -> WorkspaceOut:
    ws = Workspace(name=name.strip(), slug=await unique_slug(db, name), created_by_id=user.id)
    db.add(ws)
    await db.flush()
    db.add(WorkspaceMember(workspace_id=ws.id, user_id=user.id, role=Role.OWNER))
    await db.commit()
    return WorkspaceOut(id=ws.id, name=ws.name, slug=ws.slug, plan=ws.plan, role=Role.OWNER, created_at=ws.created_at)


async def update(db: AsyncSession, ctx: WorkspaceContext, *, name: str | None, slug: str | None) -> WorkspaceOut:
    ctx.require(Action.MANAGE_SETTINGS)
    ws = await db.get(Workspace, ctx.workspace_id)
    assert ws is not None
    if name:
        ws.name = name.strip()
    if slug and slug != ws.slug:
        taken = await db.scalar(select(func.count()).select_from(Workspace).where(Workspace.slug == slug))
        if taken:
            raise ConflictError("That workspace URL is already taken", code="slug_taken")
        ws.slug = slug
    await db.commit()
    return WorkspaceOut(id=ws.id, name=ws.name, slug=ws.slug, plan=ws.plan, role=ctx.role, created_at=ws.created_at)


async def delete(db: AsyncSession, ctx: WorkspaceContext) -> None:
    ctx.require(Action.DELETE_WORKSPACE)
    active = await db.scalar(
        select(func.count()).select_from(Execution).where(Execution.workspace_id == ctx.workspace_id, Execution.status.not_in(TERMINAL_EXECUTION_STATUSES))
    )
    if active:
        # Their browsers would be orphaned mid-run; stop them first.
        raise ConflictError("Stop this workspace's running tasks before deleting it", code="workspace_busy")
    memberships = await db.scalar(select(func.count()).select_from(WorkspaceMember).where(WorkspaceMember.user_id == ctx.user_id))
    if (memberships or 0) <= 1:
        raise ConflictError("You can't delete your only workspace", code="last_workspace")
    ws = await db.get(Workspace, ctx.workspace_id)
    if ws is not None:
        await db.delete(ws)
        await db.commit()


def _member_out(m: WorkspaceMember, u: User) -> MemberOut:
    return MemberOut(id=m.id, user_id=u.id, email=u.email, full_name=u.full_name, role=m.role, joined_at=m.created_at, last_active_at=u.last_login_at)


async def list_members(db: AsyncSession, ctx: WorkspaceContext) -> list[MemberOut]:
    rows = (
        await db.execute(
            select(WorkspaceMember, User)
            .join(User, User.id == WorkspaceMember.user_id)
            .where(WorkspaceMember.workspace_id == ctx.workspace_id)
            .order_by(WorkspaceMember.created_at)
        )
    ).all()
    return [_member_out(m, u) for m, u in rows]


async def list_invitations(db: AsyncSession, ctx: WorkspaceContext) -> list[InvitationOut]:
    ctx.require(Action.MANAGE_MEMBERS)
    rows = await db.scalars(
        select(WorkspaceInvitation).where(
            WorkspaceInvitation.workspace_id == ctx.workspace_id,
            WorkspaceInvitation.accepted_at.is_(None),
            WorkspaceInvitation.revoked_at.is_(None),
        )
    )
    return [InvitationOut.model_validate(i) for i in rows]


async def invite(db: AsyncSession, ctx: WorkspaceContext, email: str, role: Role) -> InviteResult:
    ctx.require(Action.MANAGE_MEMBERS)
    ensure_can_assign_role(ctx.role, role)
    existing_user = await get_user_by_email(db, email)
    if existing_user is not None:
        already = await db.scalar(
            select(WorkspaceMember).where(WorkspaceMember.workspace_id == ctx.workspace_id, WorkspaceMember.user_id == existing_user.id)
        )
        if already:
            raise ConflictError("This person is already a member", code="already_member")
        member = WorkspaceMember(workspace_id=ctx.workspace_id, user_id=existing_user.id, role=role)
        db.add(member)
        await db.commit()
        await db.refresh(member)
        await send_email(existing_user.email, f"You were added to {ctx.workspace.name}", f"{ctx.user.full_name} added you to the workspace {ctx.workspace.name}.")
        return InviteResult(status="added", member=_member_out(member, existing_user))

    raw = generate_opaque_token()
    inv = WorkspaceInvitation(
        workspace_id=ctx.workspace_id,
        email=email.lower(),
        role=role,
        token_hash=hash_token(raw),
        invited_by_id=ctx.user_id,
        expires_at=now_utc() + timedelta(days=7),
    )
    db.add(inv)
    await db.commit()
    link = f"{get_settings().public_app_url.rstrip('/')}/register?invite={raw}"
    await send_email(email, f"Join {ctx.workspace.name}", f"{ctx.user.full_name} invited you to {ctx.workspace.name}.\n\n{link}\n")
    return InviteResult(status="invited", invitation=InvitationOut.model_validate(inv))


async def revoke_invitation(db: AsyncSession, ctx: WorkspaceContext, invitation_id: uuid.UUID) -> None:
    ctx.require(Action.MANAGE_MEMBERS)
    inv = await db.scalar(select(WorkspaceInvitation).where(WorkspaceInvitation.id == invitation_id, WorkspaceInvitation.workspace_id == ctx.workspace_id))
    if inv is None:
        raise NotFoundError("Invitation not found")
    inv.revoked_at = now_utc()
    await db.commit()


async def _get_member(db: AsyncSession, ctx: WorkspaceContext, member_id: uuid.UUID) -> tuple[WorkspaceMember, User]:
    row = (
        await db.execute(
            select(WorkspaceMember, User)
            .join(User, User.id == WorkspaceMember.user_id)
            .where(WorkspaceMember.id == member_id, WorkspaceMember.workspace_id == ctx.workspace_id)
        )
    ).first()
    if row is None:
        raise NotFoundError("Member not found")
    return row[0], row[1]


async def _owner_count(db: AsyncSession, workspace_id: uuid.UUID) -> int:
    return int(
        await db.scalar(
            select(func.count()).select_from(WorkspaceMember).where(WorkspaceMember.workspace_id == workspace_id, WorkspaceMember.role == Role.OWNER)
        )
        or 0
    )


async def update_member_role(db: AsyncSession, ctx: WorkspaceContext, member_id: uuid.UUID, role: Role) -> MemberOut:
    ctx.require(Action.MANAGE_MEMBERS)
    member, user = await _get_member(db, ctx, member_id)
    ensure_can_assign_role(ctx.role, role)
    if member.role == Role.OWNER and ctx.role != Role.OWNER:
        raise PermissionDeniedError("Only owners can change an owner's role")
    if member.role == Role.OWNER and role != Role.OWNER and await _owner_count(db, ctx.workspace_id) <= 1:
        raise ValidationFailedError("A workspace must keep at least one owner", code="last_owner")
    member.role = role
    await db.commit()
    return _member_out(member, user)


async def remove_member(db: AsyncSession, ctx: WorkspaceContext, member_id: uuid.UUID) -> None:
    member, _ = await _get_member(db, ctx, member_id)
    leaving_self = member.user_id == ctx.user_id
    if not leaving_self:
        ctx.require(Action.MANAGE_MEMBERS)
        if member.role == Role.OWNER and ctx.role != Role.OWNER:
            raise PermissionDeniedError("Only owners can remove an owner")
    if member.role == Role.OWNER and await _owner_count(db, ctx.workspace_id) <= 1:
        raise ValidationFailedError("A workspace must keep at least one owner", code="last_owner")
    await db.delete(member)
    await db.commit()
