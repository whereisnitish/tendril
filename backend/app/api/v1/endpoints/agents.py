from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy import select

from app.api.deps import DB, Ctx, RedisDep
from app.core.exceptions import InvalidStateTransitionError
from app.db.enums import ExecutionStatus
from app.db.models import Execution
from app.schemas.agents import AgentCreate, AgentListQuery, AgentOut, AgentUpdate
from app.schemas.common import Page, PageParams
from app.services.agents import service
from app.services.executions.service import request_control

router = APIRouter(prefix="/agents", tags=["agents"])


@router.get("", response_model=Page[AgentOut])
async def list_agents(ctx: Ctx, db: DB, q: Annotated[AgentListQuery, Depends()], page: Annotated[PageParams, Depends()]) -> Page[AgentOut]:
    return await service.list_agents(db, ctx, q, page)


@router.post("", response_model=AgentOut, status_code=status.HTTP_201_CREATED)
async def create_agent(body: AgentCreate, ctx: Ctx, db: DB) -> AgentOut:
    return await service.create_agent(db, ctx, body)


@router.get("/{agent_id}", response_model=AgentOut)
async def get_agent(agent_id: uuid.UUID, ctx: Ctx, db: DB) -> AgentOut:
    return await service.get_agent_out(db, ctx, agent_id)


@router.patch("/{agent_id}", response_model=AgentOut)
async def update_agent(agent_id: uuid.UUID, body: AgentUpdate, ctx: Ctx, db: DB) -> AgentOut:
    return await service.update_agent(db, ctx, agent_id, body)


@router.delete("/{agent_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_agent(agent_id: uuid.UUID, ctx: Ctx, db: DB) -> None:
    """Archives the agent (history is preserved). Fails while executions are active."""
    await service.archive_agent(db, ctx, agent_id)


@router.post("/{agent_id}/duplicate", response_model=AgentOut, status_code=status.HTTP_201_CREATED)
async def duplicate_agent(agent_id: uuid.UUID, ctx: Ctx, db: DB) -> AgentOut:
    return await service.duplicate_agent(db, ctx, agent_id)


@router.post("/{agent_id}/pause", response_model=AgentOut)
async def pause_agent(agent_id: uuid.UUID, ctx: Ctx, db: DB, redis: RedisDep) -> AgentOut:
    """Stops new executions from starting and asks running ones to pause at their next safe point."""
    agent = await service.set_paused(db, ctx, agent_id, True)
    running = await db.scalars(select(Execution.id).where(Execution.agent_id == agent.id, Execution.status == ExecutionStatus.RUNNING))
    for execution_id in running:
        try:
            await request_control(db, redis, ctx, execution_id, "pause", "agent_paused")
        except InvalidStateTransitionError:
            pass  # finished in the meantime
    return await service.get_agent_out(db, ctx, agent.id)


@router.post("/{agent_id}/resume", response_model=AgentOut)
async def resume_agent(agent_id: uuid.UUID, ctx: Ctx, db: DB, redis: RedisDep) -> AgentOut:
    """Allows new executions and resumes executions that were paused because the agent was paused."""
    agent = await service.set_paused(db, ctx, agent_id, False)
    paused = await db.scalars(select(Execution).where(Execution.agent_id == agent.id, Execution.status == ExecutionStatus.PAUSED))
    for execution in paused:
        if (execution.state or {}).get("pauseReason") == "agent_paused":
            try:
                await request_control(db, redis, ctx, execution.id, "resume", "agent_resumed")
            except InvalidStateTransitionError:
                pass
    return await service.get_agent_out(db, ctx, agent.id)
