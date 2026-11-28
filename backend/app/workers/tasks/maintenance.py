"""Periodic jobs (Celery beat): scheduled tasks, stale executions, orphan browsers."""

from __future__ import annotations

import asyncio
import logging
import time
from datetime import timedelta

from sqlalchemy import delete, or_, select

from app.browser.provisioner import LABEL_CREATED, get_provisioner
from app.core.config import get_settings
from app.core.redis import create_redis
from app.core.security import now_utc
from app.db.enums import TERMINAL_EXECUTION_STATUSES, AgentStatus, BrowserSessionStatus, ExecutionStatus, ExecutionTrigger
from app.db.models import Agent, BrowserSession, Execution, ExecutionEvent, Task
from app.db.session import get_engine, session_scope
from app.services.browser_sessions import kept
from app.services.executions import state_machine as sm
from app.services.executions.events import add_log, emit_event
from app.services.executions.service import ACTIVE, create_execution
from app.websocket.events import EventType
from app.workers.celery_app import celery_app

logger = logging.getLogger(__name__)


def _run(coro):  # noqa: ANN001, ANN202
    async def _wrapped():  # noqa: ANN202
        try:
            return await coro
        finally:
            await get_engine(True).dispose()

    return asyncio.run(_wrapped())


async def dispatch_scheduled() -> int:
    """Start tasks whose scheduledAt has passed (exactly once, via an idempotency key)."""
    started = 0
    redis = create_redis()
    try:
        async with session_scope() as db:
            due = (await db.scalars(select(Task).where(Task.scheduled_at.is_not(None), Task.scheduled_at <= now_utc()).limit(200))).all()
            for task in due:
                key = f"schedule:{task.id}:{task.scheduled_at.isoformat()}"
                agent = await db.get(Agent, task.agent_id)
                busy = await db.scalar(select(Execution.id).where(Execution.task_id == task.id, Execution.status.in_(ACTIVE)).limit(1))
                if agent is None or agent.status in (AgentStatus.PAUSED, AgentStatus.ARCHIVED) or busy:
                    continue  # retried on the next tick
                await create_execution(db, redis, workspace_id=task.workspace_id, task=task, agent=agent, user_id=task.created_by_id, trigger=ExecutionTrigger.SCHEDULE, idempotency_key=key)
                task.scheduled_at = None
                await db.commit()
                started += 1
    finally:
        await redis.aclose()
    return started


async def reap_stale() -> int:
    """Fail executions whose worker stopped sending heartbeats (crash, OOM, redeploy)."""
    settings = get_settings()
    cutoff = now_utc() - timedelta(seconds=settings.stale_execution_seconds)
    reaped = 0
    redis = create_redis()
    try:
        async with session_scope() as db:
            stale = (
                await db.scalars(
                    select(Execution).where(
                        Execution.status.in_((ExecutionStatus.RUNNING, ExecutionStatus.PAUSED, ExecutionStatus.WAITING_FOR_APPROVAL)),
                        or_(Execution.heartbeat_at.is_(None), Execution.heartbeat_at < cutoff),
                    )
                )
            ).all()
            provisioner = get_provisioner()
            for execution in stale:
                if not await sm.transition(db, execution, ExecutionStatus.FAILED, error_code="worker_lost", error_message="The worker running this execution stopped responding"):
                    continue
                await add_log(db, execution.id, execution.workspace_id, "Execution failed: worker heartbeat lost", source="system")
                await emit_event(db, redis, execution.id, execution.workspace_id, EventType.EXECUTION_FAILED, {"code": "worker_lost", "message": "The worker stopped responding"})
                session = await db.scalar(select(BrowserSession).where(BrowserSession.execution_id == execution.id))
                if session is not None:
                    if session.container_id:
                        try:
                            await provisioner.remove_by_id(session.container_id)
                        except Exception:  # noqa: BLE001
                            logger.warning("Could not remove container of stale execution", exc_info=True)
                    session.status, session.ended_at = BrowserSessionStatus.ERROR, now_utc()
                    session.error = "worker_lost"
                    await db.commit()
                reaped += 1
    finally:
        await redis.aclose()
    return reaped


async def close_idle_browsers() -> int:
    """Close kept chat browsers that were idle too long or released by the user."""
    redis = create_redis()
    try:
        async with session_scope() as db:
            return await kept.close_due(db, redis)
    finally:
        await redis.aclose()


LIVE_BROWSER_STATUSES = (
    BrowserSessionStatus.STARTING,
    BrowserSessionStatus.READY,
    BrowserSessionStatus.PAUSED,
    BrowserSessionStatus.TAKEOVER,
    BrowserSessionStatus.IDLE,
)


async def reap_browsers() -> int:
    """Remove browser containers with no live session, or older than the maximum age."""
    settings = get_settings()
    if settings.browser_runtime != "docker":
        return 0
    provisioner = get_provisioner()
    removed = 0
    async with session_scope() as db:
        # A kept chat browser is reused by later runs, so a container is live if *any*
        # live session row points at it (not just the one in its labels).
        live_containers = set(
            (await db.scalars(select(BrowserSession.container_id).where(BrowserSession.status.in_(LIVE_BROWSER_STATUSES), BrowserSession.container_id.is_not(None)))).all()
        )
        for container in await provisioner.list_managed():
            created = int(container["labels"].get(LABEL_CREATED, "0") or 0)
            too_old = time.time() - created > settings.browser_max_age_seconds
            live = container["id"] in live_containers
            # Give just-created containers a grace period (their DB row may not be committed yet).
            young = time.time() - created < 120
            if (not live and not young) or too_old:
                await provisioner.remove_by_id(container["id"])
                removed += 1
    return removed


async def prune_events(days: int = 30) -> int:
    """Drop event streams of long-finished executions (logs, outputs and artifacts are kept)."""
    async with session_scope() as db:
        old = select(Execution.id).where(Execution.status.in_(TERMINAL_EXECUTION_STATUSES), Execution.completed_at < now_utc() - timedelta(days=days))
        result = await db.execute(delete(ExecutionEvent).where(ExecutionEvent.execution_id.in_(old)))
        await db.commit()
        return result.rowcount or 0


@celery_app.task(name="tendril.maintenance.close_idle_browsers", ignore_result=True)
def close_idle_browsers_task() -> int:
    return _run(close_idle_browsers())


@celery_app.task(name="tendril.maintenance.dispatch_scheduled", ignore_result=True)
def dispatch_scheduled_task() -> int:
    return _run(dispatch_scheduled())


@celery_app.task(name="tendril.maintenance.reap_stale", ignore_result=True)
def reap_stale_task() -> int:
    return _run(reap_stale())


@celery_app.task(name="tendril.maintenance.reap_browsers", ignore_result=True)
def reap_browsers_task() -> int:
    return _run(reap_browsers())


@celery_app.task(name="tendril.maintenance.prune_events", ignore_result=True)
def prune_events_task() -> int:
    return _run(prune_events())

