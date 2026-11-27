"""Everything a graph node needs for one execution, plus control handling.

Only the main flow uses `db` (an AsyncSession is not safe for concurrent use).
The heartbeat runs in its own task with its own short-lived sessions.
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import logging
import time
import uuid
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

from redis.asyncio import Redis
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.browser.base import BrowserRuntime
from app.core.config import Settings
from app.core.security import now_utc
from app.db.enums import ArtifactKind, BrowserSessionStatus, ExecutionStatus, LogLevel, ToolPermission, UsageKind
from app.db.models import Agent, BrowserSession, Execution, ExecutionArtifact, UsageRecord
from app.db.session import session_scope
from app.orchestration.controls import ControlChannel, ExecutionCancelled
from app.orchestration.state import AgentState, snapshot
from app.services.executions import state_machine as sm
from app.services.executions.events import add_log, emit_event
from app.services.llm.client import LLMClient, LLMResponse, ResolvedModel
from app.services.storage import StorageBackend, make_key
from app.websocket.events import EventType

logger = logging.getLogger(__name__)


class ApprovalTimeout(Exception):
    pass


@dataclass
class Limits:
    max_steps: int
    max_browser_actions: int
    deadline: float  # time.monotonic()
    max_token_budget: int | None
    tool_timeout: float
    approval_timeout: float


@dataclass
class RunContext:
    db: AsyncSession
    redis: Redis
    settings: Settings
    execution: Execution
    agent: Agent
    task_config: dict[str, Any]
    inputs: dict[str, Any]
    model: ResolvedModel
    llm: LLMClient
    runtime: BrowserRuntime
    session: BrowserSession
    controls: ControlChannel
    storage: StorageBackend
    limits: Limits
    allowed_tools: set[ToolPermission]
    tool_schemas: list[dict[str, Any]] = field(default_factory=list)
    exposed_tools: set[str] = field(default_factory=set)
    capture_screenshots: bool = True
    #: Workspace allowlist (Settings → Security). Empty = any public domain.
    allowed_domains: list[str] = field(default_factory=list)
    takeover_user: str | None = None
    #: Text the human sent with their last approve/reject (e.g. an answer to a help request).
    human_note: str | None = None

    # ----------------------------------------------------------- events/logs
    async def emit(self, event: str, data: dict[str, Any] | None = None) -> None:
        await emit_event(self.db, self.redis, self.execution.id, self.execution.workspace_id, event, data)

    async def log(self, message: str, level: LogLevel = LogLevel.INFO, source: str = "agent", data: dict[str, Any] | None = None) -> None:
        await add_log(self.db, self.execution.id, self.execution.workspace_id, message, level=level, source=source, data=data)
        await self.db.commit()

    async def persist(self, state: AgentState, current_action: str | None = None, **extra: Any) -> None:
        # Keys written by controls (pauseReason, awaiting) survive unless overridden.
        merged = {**(self.execution.state or {}), **snapshot(state, max_steps=self.limits.max_steps, current_action=current_action), **extra}
        usage = state.get("usage") or {}
        await self.db.execute(
            update(Execution)
            .where(Execution.id == self.execution.id)
            .values(
                state=merged,
                total_steps=state.get("step", 0),
                input_tokens=usage.get("inputTokens"),
                output_tokens=usage.get("outputTokens"),
                cost_usd=Decimal(str(round(usage["costUsd"], 6))) if usage.get("costUsd") is not None else None,
            )
        )
        await self.db.commit()
        self.execution.state = merged

    async def record_llm_usage(self, response: LLMResponse) -> None:
        self.db.add(
            UsageRecord(
                workspace_id=self.execution.workspace_id,
                execution_id=self.execution.id,
                agent_id=self.agent.id,
                kind=UsageKind.LLM_CALL,
                provider=self.model.provider,
                model=self.model.model,
                input_tokens=response.input_tokens,
                output_tokens=response.output_tokens,
                cost_usd=Decimal(str(round(response.cost_usd, 6))) if response.cost_usd is not None else None,
                quantity=1,
            )
        )
        await self.db.commit()

    async def store_artifact(self, kind: ArtifactKind, name: str, content_type: str, data: bytes, *, step: int | None, meta: dict[str, Any] | None = None, description: str | None = None) -> ExecutionArtifact:
        if len(data) > self.settings.max_artifact_bytes:
            raise ValueError("Artifact exceeds the size limit")
        key = make_key(self.execution.workspace_id, self.execution.id, name)
        await self.storage.put(key, data, content_type)
        artifact = ExecutionArtifact(
            workspace_id=self.execution.workspace_id,
            execution_id=self.execution.id,
            kind=kind,
            name=name,
            content_type=content_type,
            size_bytes=len(data),
            sha256=hashlib.sha256(data).hexdigest(),
            storage_backend=self.storage.name,
            storage_key=key,
            step=step,
            meta=meta or {},
            description=description,
        )
        self.db.add(artifact)
        await self.db.commit()
        return artifact

    async def update_page(self, url: str | None, title: str | None) -> None:
        values: dict[str, Any] = {"last_heartbeat_at": now_utc()}
        if url:
            values["current_url"] = url[:2048]
        if title is not None:
            values["page_title"] = title[:500]
        await self.db.execute(update(BrowserSession).where(BrowserSession.id == self.session.id).values(**values))
        await self.db.commit()

    async def set_session_status(self, status: BrowserSessionStatus, takeover_by: str | None = None) -> None:
        await self.db.execute(
            update(BrowserSession)
            .where(BrowserSession.id == self.session.id)
            .values(status=status, takeover_by_id=uuid.UUID(takeover_by) if takeover_by else None)
        )
        await self.db.commit()

    # ------------------------------------------------------------- controls
    def time_left(self) -> float:
        return self.limits.deadline - time.monotonic()

    async def _transition(self, target: ExecutionStatus, **fields: Any) -> bool:
        ok = await sm.transition(self.db, self.execution, target, **fields)
        if not ok:
            await self.db.refresh(self.execution)
        return ok

    async def _check_cancelled_externally(self) -> None:
        await self.db.refresh(self.execution, attribute_names=["status"])
        if self.execution.status in (ExecutionStatus.CANCELLED, ExecutionStatus.FAILED):
            raise ExecutionCancelled("Execution was ended externally")

    async def checkpoint(self) -> None:
        """Safe point between steps: apply pending pause/stop/takeover requests."""
        for request in await self.controls.drain():
            await self._apply(request, waiting_for_approval=False)
        await self._check_cancelled_externally()

    async def _apply(self, request: dict[str, Any], *, waiting_for_approval: bool) -> str | None:
        """Apply one control request. Returns 'approve'/'reject'/'released' when relevant."""
        action = request.get("action")
        user = request.get("userId")
        if action == "stop":
            raise ExecutionCancelled(request.get("reason") or "Stopped by user", user)
        if action == "pause" and self.execution.status == ExecutionStatus.RUNNING:
            await self._pause(reason=request.get("reason") or "user")
        elif action == "takeover":
            await self._takeover(user)
            if waiting_for_approval:
                return None
        elif action in ("approve", "reject") and waiting_for_approval:
            return action
        elif action == "resume" and self.execution.status == ExecutionStatus.PAUSED and not self.takeover_user:
            await self._resume()
        elif action == "release" and self.takeover_user:
            await self._release()
            return "released"
        else:
            await self.log(f"Ignored control '{action}' in state {self.execution.status.value}", LogLevel.WARNING, "system")
        return None

    async def _pause(self, reason: str) -> None:
        await self.runtime.pause()
        if await self._transition(ExecutionStatus.PAUSED):
            await self.persist_extra(pauseReason=reason)
            await self.set_session_status(BrowserSessionStatus.PAUSED)
            await self.emit(EventType.EXECUTION_PAUSED, {"reason": reason})
        await self._wait_while_paused()

    async def _wait_while_paused(self) -> None:
        """Hold the loop (browser stays alive) until resume, release or stop."""
        paused_at = time.monotonic()
        while self.execution.status == ExecutionStatus.PAUSED:
            for request in await self.controls.wait(timeout=2.0):
                await self._apply(request, waiting_for_approval=False)
            await self._check_cancelled_externally()
            if time.monotonic() - paused_at > self.limits.approval_timeout:
                raise ApprovalTimeout("Paused for too long")

    async def _resume(self) -> None:
        await self.runtime.resume()
        if await self._transition(ExecutionStatus.RUNNING):
            await self.persist_extra(pauseReason=None)
            await self.set_session_status(BrowserSessionStatus.READY)
            await self.emit(EventType.EXECUTION_RESUMED, {})

    async def _takeover(self, user: str | None) -> None:
        if self.takeover_user:
            return
        await self.runtime.pause()
        if self.execution.status == ExecutionStatus.RUNNING:
            await self._transition(ExecutionStatus.PAUSED)
            await self.persist_extra(pauseReason="takeover")
        self.takeover_user = user
        await self.set_session_status(BrowserSessionStatus.TAKEOVER, takeover_by=user)
        await self.emit(EventType.BROWSER_TAKEOVER_STARTED, {"userId": user})
        await self.log("Human takeover started: the agent is paused while a person controls the browser", LogLevel.WARNING, "system")
        if self.execution.status == ExecutionStatus.PAUSED:
            await self._wait_while_paused()

    async def _release(self) -> None:
        self.takeover_user = None
        await self.runtime.resume()
        await self.set_session_status(BrowserSessionStatus.READY)
        await self.emit(EventType.BROWSER_TAKEOVER_ENDED, {})
        await self.log("Human takeover ended: control returned to the agent", LogLevel.INFO, "system")
        if self.execution.status == ExecutionStatus.PAUSED:
            if await self._transition(ExecutionStatus.RUNNING):
                await self.persist_extra(pauseReason=None)
                await self.emit(EventType.EXECUTION_RESUMED, {"afterTakeover": True})

    async def persist_extra(self, **extra: Any) -> None:
        merged = {**(self.execution.state or {}), **extra}
        await self.db.execute(update(Execution).where(Execution.id == self.execution.id).values(state=merged))
        await self.db.commit()
        self.execution.state = merged

    async def wait_for_human(self, category: str, reason: str, details: dict[str, Any]) -> str:
        """Enter WAITING_FOR_APPROVAL and block until approve / reject / takeover+release / stop."""
        await self.runtime.pause()
        awaiting = {"category": category, "reason": reason, **details}
        # Status and reason are written together so clients never see one without the other.
        if await self._transition(ExecutionStatus.WAITING_FOR_APPROVAL, state={**(self.execution.state or {}), "awaiting": awaiting}):
            self.execution.state = {**(self.execution.state or {}), "awaiting": awaiting}
        else:
            await self._check_cancelled_externally()
            await self.persist_extra(awaiting=awaiting)
        await self.emit(EventType.EXECUTION_WAITING_FOR_APPROVAL, {"category": category, "reason": reason, **details})
        await self.log(f"Waiting for a human: {reason}", LogLevel.WARNING, "agent")
        started = time.monotonic()
        try:
            while True:
                for request in await self.controls.wait(timeout=2.0):
                    decision = await self._apply(request, waiting_for_approval=True)
                    if decision in ("approve", "reject", "released"):
                        note = str(request.get("reason") or "").strip()
                        self.human_note = note[:2000] or None
                        if self.execution.status != ExecutionStatus.RUNNING:
                            await self._transition(ExecutionStatus.RUNNING)
                        await self.runtime.resume()
                        await self.set_session_status(BrowserSessionStatus.READY)
                        await self.emit(EventType.EXECUTION_RESUMED, {"decision": decision, "by": request.get("userId")})
                        return decision
                await self._check_cancelled_externally()
                if time.monotonic() - started > self.limits.approval_timeout:
                    raise ApprovalTimeout("No human response before the approval timeout")
        finally:
            await self.persist_extra(awaiting=None)


@contextlib.asynccontextmanager
async def heartbeat(execution_id: uuid.UUID, session_id: uuid.UUID | None, interval: float):
    """Background liveness signal used by the stale-execution reaper."""

    async def _beat() -> None:
        while True:
            try:
                async with session_scope() as db:
                    await db.execute(update(Execution).where(Execution.id == execution_id).values(heartbeat_at=now_utc()))
                    if session_id:
                        await db.execute(update(BrowserSession).where(BrowserSession.id == session_id).values(last_heartbeat_at=now_utc()))
                    await db.commit()
            except Exception:  # noqa: BLE001 - next beat retries
                logger.warning("Heartbeat failed", exc_info=True, extra={"execution_id": execution_id})
            await asyncio.sleep(interval)

    task = asyncio.create_task(_beat())
    try:
        yield
    finally:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task
