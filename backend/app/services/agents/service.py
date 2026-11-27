"""Agent management. Every query is scoped to the caller's workspace."""

from __future__ import annotations

import uuid

from sqlalchemy import Select, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError, NotFoundError, ValidationFailedError
from app.core.permissions import Action
from app.core.security import now_utc
from app.db.enums import AgentStatus, ExecutionStatus, ToolPermission
from app.db.models import Agent, AgentToolPermission, Execution, LLMCredential, LLMProvider
from app.schemas.agents import (
    DEFAULT_TOOL_PERMISSIONS,
    AgentCreate,
    AgentListQuery,
    AgentOut,
    AgentStats,
    AgentUpdate,
    BrowserConfig,
    LLMConfig,
)
from app.schemas.common import Page, PageParams
from app.services.context import WorkspaceContext

ACTIVE_EXECUTION_STATUSES = (ExecutionStatus.QUEUED, ExecutionStatus.RUNNING, ExecutionStatus.PAUSED, ExecutionStatus.WAITING_FOR_APPROVAL)


def to_out(agent: Agent, stats: AgentStats | None = None) -> AgentOut:
    perms = {**DEFAULT_TOOL_PERMISSIONS, **{p.tool: p.allowed for p in agent.tool_permissions}}
    return AgentOut(
        id=agent.id,
        name=agent.name,
        description=agent.description,
        icon=agent.icon,
        color=agent.color,
        system_prompt=agent.system_prompt,
        instructions=agent.instructions,
        status=agent.status,
        llm=LLMConfig(
            provider=agent.llm_provider_id,
            model=agent.llm_model,
            credential_id=agent.credential_id,
            temperature=agent.temperature,
            max_tokens=agent.max_tokens,
            max_steps=agent.max_steps,
            max_token_budget=agent.max_token_budget,
        ),
        browser=BrowserConfig.model_validate(agent.browser_config or {}),
        tool_permissions=perms,
        require_approval_for_sensitive_actions=agent.require_approval_for_sensitive_actions,
        stats=stats or AgentStats(),
        last_execution_at=agent.last_execution_at,
        created_by_id=agent.created_by_id,
        created_at=agent.created_at,
        updated_at=agent.updated_at,
        archived_at=agent.archived_at,
    )


async def _validate_llm(db: AsyncSession, ctx: WorkspaceContext, llm: LLMConfig) -> None:
    provider = await db.get(LLMProvider, llm.provider)
    if provider is None or not provider.is_enabled:
        raise ValidationFailedError(f"Unknown provider '{llm.provider}'", code="unknown_provider")
    if llm.credential_id is not None:
        cred = await db.scalar(select(LLMCredential).where(LLMCredential.id == llm.credential_id, LLMCredential.workspace_id == ctx.workspace_id))
        if cred is None:
            raise ValidationFailedError("Credential not found in this workspace", code="credential_not_found")
        if cred.provider_id != llm.provider:
            raise ValidationFailedError("The credential belongs to a different provider", code="credential_provider_mismatch")


def _check_workspace_policy(ctx: WorkspaceContext, perms: dict[ToolPermission, bool] | None) -> None:
    """Workspace security settings can forbid JavaScript execution for every agent."""
    from app.services.settings.service import effective

    if (perms or {}).get(ToolPermission.EXECUTE_JS) and not effective(ctx.workspace.settings).security.allow_js_execution:
        raise ValidationFailedError("JavaScript execution is disabled for this workspace (Settings → Security)", code="js_execution_disabled")


def _apply_permissions(agent: Agent, perms: dict[ToolPermission, bool] | None) -> None:
    merged = {**DEFAULT_TOOL_PERMISSIONS, **(perms or {})}
    existing = {p.tool: p for p in agent.tool_permissions}
    for tool, allowed in merged.items():
        if tool in existing:
            existing[tool].allowed = allowed
        else:
            agent.tool_permissions.append(AgentToolPermission(tool=tool, allowed=allowed))


def _apply_llm(agent: Agent, llm: LLMConfig) -> None:
    agent.llm_provider_id = llm.provider
    agent.llm_model = llm.model
    agent.credential_id = llm.credential_id
    agent.temperature = llm.temperature
    agent.max_tokens = llm.max_tokens
    agent.max_steps = llm.max_steps
    agent.max_token_budget = llm.max_token_budget


async def stats_for(db: AsyncSession, agent_ids: list[uuid.UUID]) -> dict[uuid.UUID, AgentStats]:
    if not agent_ids:
        return {}
    rows = await db.execute(
        select(
            Execution.agent_id,
            func.count(),
            func.count().filter(Execution.status == ExecutionStatus.COMPLETED),
            func.count().filter(Execution.status == ExecutionStatus.FAILED),
            func.count().filter(Execution.status.in_(ACTIVE_EXECUTION_STATUSES)),
            func.avg(Execution.duration_ms).filter(Execution.status == ExecutionStatus.COMPLETED),
        )
        .where(Execution.agent_id.in_(agent_ids))
        .group_by(Execution.agent_id)
    )
    out: dict[uuid.UUID, AgentStats] = {}
    for agent_id, total, completed, failed, running, avg_ms in rows.all():
        finished = completed + failed
        out[agent_id] = AgentStats(
            executions_total=total,
            executions_completed=completed,
            executions_failed=failed,
            running=running,
            avg_duration_seconds=round(float(avg_ms) / 1000, 1) if avg_ms is not None else None,
            success_rate=round(completed / finished, 4) if finished else None,
        )
    return out


async def get_agent(db: AsyncSession, ctx: WorkspaceContext, agent_id: uuid.UUID, *, include_archived: bool = True) -> Agent:
    stmt = select(Agent).where(Agent.id == agent_id, Agent.workspace_id == ctx.workspace_id)
    if not include_archived:
        stmt = stmt.where(Agent.status != AgentStatus.ARCHIVED)
    agent = await db.scalar(stmt)
    if agent is None:
        raise NotFoundError("Agent not found")
    return agent


async def get_agent_out(db: AsyncSession, ctx: WorkspaceContext, agent_id: uuid.UUID) -> AgentOut:
    agent = await get_agent(db, ctx, agent_id)
    return to_out(agent, (await stats_for(db, [agent.id])).get(agent.id))


async def create_agent(db: AsyncSession, ctx: WorkspaceContext, body: AgentCreate) -> AgentOut:
    ctx.require(Action.MANAGE_AGENTS)
    await _validate_llm(db, ctx, body.llm)
    agent = Agent(
        workspace_id=ctx.workspace_id,
        created_by_id=ctx.user_id,
        name=body.name.strip(),
        description=body.description,
        icon=body.icon,
        color=body.color,
        system_prompt=body.system_prompt,
        instructions=body.instructions,
        status=AgentStatus.IDLE,
        browser_config=body.browser.model_dump(mode="json"),
        require_approval_for_sensitive_actions=body.require_approval_for_sensitive_actions,
        tool_permissions=[],
    )
    _apply_llm(agent, body.llm)
    _check_workspace_policy(ctx, body.tool_permissions)
    _apply_permissions(agent, body.tool_permissions)
    db.add(agent)
    await db.commit()
    await db.refresh(agent)
    return to_out(agent)


async def update_agent(db: AsyncSession, ctx: WorkspaceContext, agent_id: uuid.UUID, body: AgentUpdate) -> AgentOut:
    ctx.require(Action.MANAGE_AGENTS)
    agent = await get_agent(db, ctx, agent_id, include_archived=False)
    for field in ("name", "description", "icon", "color", "system_prompt", "instructions", "require_approval_for_sensitive_actions"):
        if field in body.model_fields_set and getattr(body, field) is not None:
            setattr(agent, field, getattr(body, field))
    if body.llm is not None:
        await _validate_llm(db, ctx, body.llm)
        _apply_llm(agent, body.llm)
    if body.browser is not None:
        agent.browser_config = body.browser.model_dump(mode="json")
    if body.tool_permissions is not None:
        current = {p.tool: p.allowed for p in agent.tool_permissions}
        _check_workspace_policy(ctx, body.tool_permissions)
        _apply_permissions(agent, {**current, **body.tool_permissions})
    await db.commit()
    await db.refresh(agent)
    return to_out(agent, (await stats_for(db, [agent.id])).get(agent.id))


async def duplicate_agent(db: AsyncSession, ctx: WorkspaceContext, agent_id: uuid.UUID) -> AgentOut:
    ctx.require(Action.MANAGE_AGENTS)
    src = await get_agent(db, ctx, agent_id, include_archived=False)
    copy = Agent(
        workspace_id=ctx.workspace_id,
        created_by_id=ctx.user_id,
        name=f"{src.name} (copy)"[:120],
        description=src.description,
        icon=src.icon,
        color=src.color,
        system_prompt=src.system_prompt,
        instructions=src.instructions,
        status=AgentStatus.IDLE,
        llm_provider_id=src.llm_provider_id,
        llm_model=src.llm_model,
        credential_id=src.credential_id,
        temperature=src.temperature,
        max_tokens=src.max_tokens,
        max_steps=src.max_steps,
        max_token_budget=src.max_token_budget,
        browser_config=dict(src.browser_config),
        require_approval_for_sensitive_actions=src.require_approval_for_sensitive_actions,
        tool_permissions=[AgentToolPermission(tool=p.tool, allowed=p.allowed) for p in src.tool_permissions],
    )
    db.add(copy)
    await db.commit()
    await db.refresh(copy)
    return to_out(copy)


async def running_execution_ids(db: AsyncSession, agent_id: uuid.UUID) -> list[uuid.UUID]:
    rows = await db.scalars(select(Execution.id).where(Execution.agent_id == agent_id, Execution.status.in_(ACTIVE_EXECUTION_STATUSES)))
    return list(rows)


async def set_paused(db: AsyncSession, ctx: WorkspaceContext, agent_id: uuid.UUID, paused: bool) -> Agent:
    """Pausing blocks new executions; the caller also requests a pause on running ones."""
    ctx.require(Action.MANAGE_AGENTS)
    agent = await get_agent(db, ctx, agent_id, include_archived=False)
    if paused:
        if agent.status == AgentStatus.PAUSED:
            raise ConflictError("Agent is already paused", code="invalid_state_transition")
        agent.status = AgentStatus.PAUSED
    else:
        if agent.status != AgentStatus.PAUSED:
            raise ConflictError("Agent is not paused", code="invalid_state_transition")
        agent.status = AgentStatus.ACTIVE if await running_execution_ids(db, agent.id) else AgentStatus.IDLE
    await db.commit()
    return agent


async def archive_agent(db: AsyncSession, ctx: WorkspaceContext, agent_id: uuid.UUID) -> None:
    """Soft delete: history (tasks, executions) stays intact."""
    ctx.require(Action.MANAGE_AGENTS)
    agent = await get_agent(db, ctx, agent_id, include_archived=False)
    if await running_execution_ids(db, agent.id):
        raise ConflictError("Stop this agent's running executions before deleting it", code="agent_busy")
    agent.status = AgentStatus.ARCHIVED
    agent.archived_at = now_utc()
    await db.commit()


def _apply_query(stmt: Select, q: AgentListQuery) -> Select:
    if not q.include_archived and q.status != AgentStatus.ARCHIVED:
        stmt = stmt.where(Agent.status != AgentStatus.ARCHIVED)
    if q.status:
        stmt = stmt.where(Agent.status == q.status)
    if q.provider:
        stmt = stmt.where(Agent.llm_provider_id == q.provider)
    if q.search:
        like = f"%{q.search.strip().lower()}%"
        stmt = stmt.where(or_(func.lower(Agent.name).like(like), func.lower(Agent.description).like(like)))
    return stmt


async def list_agents(db: AsyncSession, ctx: WorkspaceContext, q: AgentListQuery, page: PageParams) -> Page[AgentOut]:
    base = _apply_query(select(Agent).where(Agent.workspace_id == ctx.workspace_id), q)
    total = await db.scalar(select(func.count()).select_from(base.subquery())) or 0
    desc = q.sort.startswith("-")
    column = {"name": func.lower(Agent.name), "created_at": Agent.created_at, "last_execution_at": Agent.last_execution_at}[q.sort.lstrip("-")]
    order = [column.desc().nulls_last() if desc else column.asc().nulls_last(), Agent.id]
    if q.sort.lstrip("-") == "last_execution_at":
        order.insert(0, case((Agent.last_execution_at.is_(None), 1), else_=0))
    agents = list(await db.scalars(base.order_by(*order).offset(page.offset).limit(page.page_size)))
    stats = await stats_for(db, [a.id for a in agents])
    return Page(items=[to_out(a, stats.get(a.id)) for a in agents], total=total, page=page.page, page_size=page.page_size)
