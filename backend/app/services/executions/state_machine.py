"""Execution lifecycle rules. Every status change goes through `transition()`.

Transitions are applied with a conditional UPDATE (`WHERE status IN (...)`),
so concurrent writers (API, worker, reaper) can't produce an invalid state:
whoever loses the race gets `False` back.
"""

from __future__ import annotations

import logging
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import InvalidStateTransitionError
from app.core.security import now_utc
from app.db.enums import ExecutionStatus as S
from app.db.enums import TaskStatus
from app.db.models import Execution, Task
from app.workers import dispatch

logger = logging.getLogger(__name__)

TRANSITIONS: dict[S, frozenset[S]] = {
    S.QUEUED: frozenset({S.RUNNING, S.CANCELLED, S.FAILED}),
    S.RUNNING: frozenset({S.PAUSED, S.WAITING_FOR_APPROVAL, S.COMPLETED, S.FAILED, S.CANCELLED}),
    S.PAUSED: frozenset({S.RUNNING, S.CANCELLED, S.FAILED}),
    S.WAITING_FOR_APPROVAL: frozenset({S.RUNNING, S.PAUSED, S.CANCELLED, S.FAILED}),
    S.COMPLETED: frozenset(),
    S.FAILED: frozenset(),
    S.CANCELLED: frozenset(),
}

#: The task mirrors the status of its latest execution.
TASK_STATUS_FOR: dict[S, TaskStatus] = {
    S.QUEUED: TaskStatus.QUEUED,
    S.RUNNING: TaskStatus.RUNNING,
    S.PAUSED: TaskStatus.RUNNING,
    S.WAITING_FOR_APPROVAL: TaskStatus.WAITING_FOR_APPROVAL,
    S.COMPLETED: TaskStatus.COMPLETED,
    S.FAILED: TaskStatus.FAILED,
    S.CANCELLED: TaskStatus.CANCELLED,
}


class ControlAction:
    PAUSE = "pause"
    RESUME = "resume"
    STOP = "stop"
    APPROVE = "approve"
    REJECT = "reject"
    TAKEOVER = "takeover"
    RELEASE = "release"

    ALL = (PAUSE, RESUME, STOP, APPROVE, REJECT, TAKEOVER, RELEASE)


#: Statuses in which each user control is accepted.
CONTROL_ALLOWED_FROM: dict[str, frozenset[S]] = {
    ControlAction.PAUSE: frozenset({S.RUNNING}),
    ControlAction.RESUME: frozenset({S.PAUSED}),
    ControlAction.STOP: frozenset({S.QUEUED, S.RUNNING, S.PAUSED, S.WAITING_FOR_APPROVAL}),
    ControlAction.APPROVE: frozenset({S.WAITING_FOR_APPROVAL}),
    ControlAction.REJECT: frozenset({S.WAITING_FOR_APPROVAL}),
    ControlAction.TAKEOVER: frozenset({S.RUNNING, S.PAUSED, S.WAITING_FOR_APPROVAL}),
    ControlAction.RELEASE: frozenset({S.PAUSED, S.WAITING_FOR_APPROVAL}),
}


def can_transition(current: S, target: S) -> bool:
    return target in TRANSITIONS[current]


def validate_control(action: str, current: S, *, takeover_active: bool = False) -> None:
    allowed = CONTROL_ALLOWED_FROM.get(action)
    if allowed is None:
        raise InvalidStateTransitionError(f"Unknown action '{action}'")
    if current not in allowed:
        raise InvalidStateTransitionError(f"Can't {action} an execution that is {current.value}", details={"status": current.value, "action": action})
    if action == ControlAction.RESUME and takeover_active:
        raise InvalidStateTransitionError("Release human control before resuming", details={"status": current.value, "action": action})
    if action == ControlAction.RELEASE and not takeover_active:
        raise InvalidStateTransitionError("No human takeover is active", details={"status": current.value, "action": action})
    if action == ControlAction.TAKEOVER and takeover_active:
        raise InvalidStateTransitionError("Human takeover is already active", details={"status": current.value, "action": action})


async def transition(
    db: AsyncSession, execution: Execution, target: S, *, from_statuses: set[S] | None = None, **fields: Any
) -> bool:
    """Atomically move `execution` to `target`. Returns False if another writer won."""
    sources = {s for s in (from_statuses or set(TRANSITIONS)) if can_transition(s, target)}
    if not sources:
        return False
    values: dict[str, Any] = {"status": target, **fields}
    now: datetime = now_utc()
    if target == S.RUNNING and execution.started_at is None:
        values.setdefault("started_at", now)
    if target in (S.COMPLETED, S.FAILED, S.CANCELLED):
        values.setdefault("completed_at", now)
        start = values.get("started_at") or execution.started_at
        if start is not None:
            values.setdefault("duration_ms", int((now - start).total_seconds() * 1000))
    result = await db.execute(
        update(Execution).where(Execution.id == execution.id, Execution.status.in_(sources)).values(**values).returning(Execution.status)
    )
    if result.scalar_one_or_none() is None:
        # Lost the race: the UPDATE matched no row, so nothing changed. No rollback
        # (it would expire every object in the caller's session).
        return False
    await sync_task_status(db, execution.task_id, execution.id, target)
    await db.commit()
    await db.refresh(execution)
    _queue_notification(execution.id, target)
    return True


def _queue_notification(execution_id: uuid.UUID, target: S) -> None:
    """Email people about runs that need them or failed. Never breaks the transition."""
    try:
        if target == S.WAITING_FOR_APPROVAL:
            # Delayed: someone watching the run live answers before the email goes out.
            dispatch.enqueue_notification(execution_id, "approval", countdown=get_settings().approval_email_delay_seconds)
        elif target == S.FAILED:
            dispatch.enqueue_notification(execution_id, "failed")
    except Exception:
        logger.warning("Couldn't queue a notification email for execution %s", execution_id, exc_info=True)


async def sync_task_status(db: AsyncSession, task_id: uuid.UUID, execution_id: uuid.UUID, status: S) -> None:
    await db.execute(
        update(Task).where(Task.id == task_id, Task.last_execution_id == execution_id).values(status=TASK_STATUS_FOR[status])
    )
