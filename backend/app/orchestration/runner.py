"""Runs one execution end to end (called by the Celery worker)."""

from __future__ import annotations

import hashlib
import logging
import time
import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.browser.base import BrowserRuntimeError
from app.browser.manager import endpoint_of, get_runtime_factory, launch_config_for, record_session_started, remove_container
from app.browser.security import tool_allowed
from app.core.config import get_settings
from app.core.exceptions import ProviderError, UnsafeUrlError, ValidationFailedError
from app.core.redis import create_redis
from app.core.security import now_utc
from app.db.enums import AgentStatus, ArtifactKind, BrowserSessionStatus, ExecutionStatus, ExecutionTrigger, LogLevel, UsageKind
from app.db.models import Agent, BrowserSession, ConversationMessage, Execution, ExecutionArtifact, Task, UsageRecord
from app.db.session import session_scope
from app.orchestration.context import ApprovalTimeout, Limits, RunContext, heartbeat
from app.orchestration.controls import ControlChannel, ExecutionCancelled
from app.orchestration.graph import build_graph, recursion_limit
from app.orchestration.prompts import FINISH_TOOL, HELP_TOOL, mcp_tool_to_openai, system_prompt, task_message
from app.orchestration.state import AgentState, initial_state
from app.schemas.agents import BrowserConfig
from app.services.browser_sessions import kept
from app.services.executions import state_machine as sm
from app.services.executions.events import add_log, emit_event
from app.services.executions.service import create_execution
from app.services.llm.client import TRANSIENT_CODES, get_llm_client
from app.services.llm.resolver import resolve_for_agent
from app.services.settings.service import for_workspace as workspace_settings
from app.services.storage import get_storage, make_key
from app.websocket.events import EventType

logger = logging.getLogger(__name__)

RETRYABLE_CODES = TRANSIENT_CODES | {"browser_start_failed", "browser_disconnected", "worker_lost"}
OUTPUT_FILENAMES = {"json": ("output.json", "application/json"), "structured": ("output.json", "application/json"), "csv": ("output.csv", "text/csv"), "text": ("output.txt", "text/plain")}


class RunOutcome:
    REQUEUED = "requeued"
    SKIPPED = "skipped"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


async def _running_in_workspace(db: AsyncSession, workspace_id: uuid.UUID) -> int:
    return int(
        await db.scalar(
            select(func.count())
            .select_from(Execution)
            .where(Execution.workspace_id == workspace_id, Execution.status.in_((ExecutionStatus.RUNNING, ExecutionStatus.PAUSED, ExecutionStatus.WAITING_FOR_APPROVAL)))
        )
        or 0
    )


async def run_execution(execution_id: uuid.UUID, worker_id: str = "worker", requeue: Any = None) -> str:
    """Claim and run an execution. `requeue(execution_id, countdown)` re-enqueues when at capacity."""
    redis = create_redis()
    try:
        async with session_scope() as db:
            execution = await db.get(Execution, execution_id)
            if execution is None or execution.status != ExecutionStatus.QUEUED:
                return RunOutcome.SKIPPED  # cancelled before start, or already handled (redelivery)
            # The workspace may set a lower limit than the platform (Settings → Limits).
            limit = (await workspace_settings(db, execution.workspace_id)).limits.max_concurrent_executions
            if await _running_in_workspace(db, execution.workspace_id) >= limit:
                if requeue is not None:
                    await add_log(db, execution.id, execution.workspace_id, "Workspace is at its concurrent execution limit; waiting for a free slot", source="system")
                    await db.commit()
                    requeue(execution.id, 15)
                    return RunOutcome.REQUEUED
            if not await sm.transition(db, execution, ExecutionStatus.RUNNING, from_statuses={ExecutionStatus.QUEUED}, worker_id=worker_id, heartbeat_at=now_utc()):
                return RunOutcome.SKIPPED
            return await _run_claimed(db, redis, execution, requeue)
    finally:
        await redis.aclose()


async def _run_claimed(db: AsyncSession, redis: Any, execution: Execution, requeue: Any) -> str:
    settings = get_settings()
    ws = execution.workspace_id
    agent = await db.get(Agent, execution.agent_id)
    task = await db.get(Task, execution.task_id)
    assert agent is not None and task is not None
    await emit_event(db, redis, execution.id, ws, EventType.EXECUTION_STARTED, {"attempt": execution.attempt, "worker": execution.worker_id})
    if agent.status == AgentStatus.IDLE:
        agent.status = AgentStatus.ACTIVE
    agent.last_execution_at = now_utc()
    await db.commit()

    snapshot = execution.config_snapshot or {}
    task_cfg: dict[str, Any] = snapshot.get("task") or {}
    inputs: dict[str, Any] = task_cfg.get("inputs") or {}
    browser_cfg = BrowserConfig.model_validate(agent.browser_config or {})
    ws_settings = await workspace_settings(db, ws)
    timeout = min(
        task_cfg.get("timeoutSeconds") or settings.execution_default_timeout_seconds,
        settings.execution_max_timeout_seconds,
        ws_settings.limits.max_execution_timeout_seconds or settings.execution_max_timeout_seconds,
    )
    started_monotonic = time.monotonic()
    # Chat runs reuse (and then keep) their conversation's browser. The message row is
    # found through the task: it's committed before the run is queued.
    conversation_id = None
    if execution.trigger == ExecutionTrigger.CHAT:
        conversation_id = await db.scalar(select(ConversationMessage.conversation_id).where(ConversationMessage.task_id == execution.task_id).limit(1))

    session = BrowserSession(
        workspace_id=ws,
        execution_id=execution.id,
        agent_id=agent.id,
        status=BrowserSessionStatus.STARTING,
        browser=browser_cfg.browser,
        headless=browser_cfg.headless,
        viewport=browser_cfg.viewport.model_dump(),
        conversation_id=conversation_id,
    )
    db.add(session)
    await db.commit()

    runtime = get_runtime_factory()()
    controls = ControlChannel(redis, str(execution.id))
    await controls.start()
    outcome = RunOutcome.FAILED
    error: dict[str, Any] | None = None
    final: dict[str, Any] | None = None
    state: AgentState = initial_state()
    rc: RunContext | None = None
    reused = False  # continuing in the browser kept open by this chat's previous message
    kept_page: str | None = None  # where it was left (told to the agent)
    keep_browser = False
    try:
        async with heartbeat(execution.id, session.id, settings.worker_heartbeat_seconds):
            model = await resolve_for_agent(db, agent)

            endpoint = None
            previous = await kept.claim(db, redis, conversation_id, agent.id) if conversation_id else None
            if previous is not None:
                try:
                    endpoint = endpoint_of(previous)
                    await runtime.attach(endpoint)
                    reused, kept_page = True, previous.current_url
                    if previous.profile_volume:  # this run now holds the agent's profile
                        await redis.set(kept.profile_lock_key(agent.id), str(execution.id), ex=timeout + 300)
                    await add_log(db, execution.id, ws, "Continuing in the browser kept open from the previous message", source="system")
                except Exception:  # noqa: BLE001 - it's gone (crashed, reaped): start a fresh one
                    logger.info("Kept browser unavailable; starting a new one", exc_info=True, extra={"execution_id": execution.id})
                    endpoint = None
                    if previous.container_id:
                        try:
                            await remove_container(previous.container_id)
                        except Exception:  # noqa: BLE001 - the orphan reaper retries
                            logger.warning("Could not remove an unusable kept browser", exc_info=True)
            if endpoint is None:
                # Persistent profiles can't be shared by concurrent runs (Chromium locks them).
                persist_ok = True
                if browser_cfg.persist_session:
                    persist_ok = bool(await redis.set(kept.profile_lock_key(agent.id), str(execution.id), nx=True, ex=timeout + 300))
                    if not persist_ok:
                        await add_log(db, execution.id, ws, "Persistent profile is in use by another run; using an isolated profile", level=LogLevel.WARNING, source="system")
                launch = launch_config_for(agent, session.id, execution.id, persist_available=persist_ok)
                endpoint = await runtime.start_session(launch)
            await record_session_started(db, session, endpoint)
            if kept_page:
                session.current_url = kept_page[:2048]
                await db.commit()
            await emit_event(
                db, redis, execution.id, ws, EventType.BROWSER_CONNECTED,
                {"sessionId": str(session.id), "liveView": not browser_cfg.headless, "reused": reused},
            )

            allowed = agent.allowed_tools
            specs = [t for t in await runtime.list_tools() if tool_allowed(t.name, allowed)]
            rc = RunContext(
                db=db,
                redis=redis,
                settings=settings,
                execution=execution,
                agent=agent,
                task_config=task_cfg,
                inputs=inputs,
                model=model,
                llm=get_llm_client(),
                runtime=runtime,
                session=session,
                controls=controls,
                storage=get_storage(),
                limits=Limits(
                    max_steps=agent.max_steps,
                    max_browser_actions=browser_cfg.max_browser_actions,
                    deadline=started_monotonic + timeout,
                    max_token_budget=agent.max_token_budget,
                    tool_timeout=float(settings.tool_call_timeout_seconds),
                    approval_timeout=float(settings.approval_timeout_seconds),
                ),
                allowed_tools=allowed,
                tool_schemas=[mcp_tool_to_openai(t.name, t.description, t.input_schema) for t in specs] + [FINISH_TOOL, HELP_TOOL],
                exposed_tools={t.name for t in specs},
                capture_screenshots=browser_cfg.capture_screenshots,
                allowed_domains=list(ws_settings.security.allowed_domains),
            )
            await rc.log(f"Model {model.provider}/{model.model}; {len(specs)} browser tools permitted", source="system")

            request = task_message(task_cfg, inputs)
            if reused:
                where = f", on {kept_page[:300]}" if kept_page else ""
                request += (
                    f"\n\nThe browser is still open from the previous message in this chat{where} (tabs and sign-ins "
                    "are as they were). Continue from the current page unless the request needs a different one; "
                    "take a snapshot first to see it."
                )
            state["messages"] = [
                {"role": "system", "content": system_prompt(agent.system_prompt, agent.instructions)},
                {"role": "user", "content": request},
            ]
            graph = build_graph(rc)
            state = await graph.ainvoke(state, config={"recursion_limit": recursion_limit(agent.max_steps)})
            final, error = state.get("final"), state.get("error")
            if final is None and error is None:
                error = {"code": "incomplete", "message": "The agent stopped without a result"}
    except ExecutionCancelled as exc:
        outcome = RunOutcome.CANCELLED
        error = {"code": "cancelled", "message": exc.reason}
    except ApprovalTimeout as exc:
        error = {"code": "approval_timeout", "message": str(exc)}
    except ProviderError as exc:
        error = {"code": exc.code, "message": exc.message}
    except ValidationFailedError as exc:  # missing/invalid credential at run time
        error = {"code": exc.code, "message": exc.message}
    except UnsafeUrlError as exc:
        error = {"code": exc.code, "message": exc.message}
    except BrowserRuntimeError as exc:
        error = {"code": exc.code, "message": str(exc)}
    except Exception as exc:  # noqa: BLE001 - recorded and logged with traceback, never swallowed silently
        logger.exception("Execution crashed", extra={"execution_id": execution.id})
        error = {"code": "internal_error", "message": f"Unexpected error: {type(exc).__name__}"}
    finally:
        await controls.close()
        if rc is not None:
            await _final_screenshot(rc, state)
        # A chat's browser stays open for the next message unless it broke.
        keep_browser = (
            conversation_id is not None
            and settings.chat_browser_idle_seconds > 0
            and not (error and error["code"].startswith("browser"))
            and session.container_id is not None
            and (await runtime.get_session_status()).connected
        )
        try:
            await (runtime.detach() if keep_browser else runtime.stop())
        except Exception:  # noqa: BLE001
            logger.exception("Browser teardown failed", extra={"execution_id": execution.id})
            keep_browser = False
        lock = await redis.get(kept.profile_lock_key(agent.id))
        if lock == str(execution.id):
            await redis.delete(kept.profile_lock_key(agent.id))

    await db.refresh(execution)
    await _close_session(db, redis, execution, session, error, keep=keep_browser)
    if final is not None and error is None:
        outcome = await _complete(db, redis, execution, state, final)
    else:
        outcome = await _fail(db, redis, execution, task, error or {"code": "unknown", "message": "Unknown failure"}, cancelled=outcome == RunOutcome.CANCELLED, requeue=requeue)
    await _update_agent_status(db, agent)
    return outcome


async def _final_screenshot(rc: RunContext, state: AgentState) -> None:
    """Keep an image of the last page so the run can be seen after the browser is gone.

    Best effort: a crashed browser or a slow page just means no final image.
    """
    if not rc.capture_screenshots or "browser_take_screenshot" not in rc.exposed_tools:
        return
    try:
        shot = await rc.runtime.capture_screenshot(timeout=5.0)
        if shot is None:
            return
        mime, data = shot
        artifact = await rc.store_artifact(
            ArtifactKind.SCREENSHOT,
            "final." + ("png" if "png" in mime else "jpg"),
            mime,
            data,
            step=state.get("step"),
            meta={"url": state.get("current_url"), "title": state.get("page_title"), "final": True},
            description="The page when the run ended",
        )
        await rc.emit(EventType.SCREENSHOT_CREATED, {"artifactId": str(artifact.id), "step": state.get("step"), "url": state.get("current_url"), "final": True})
    except Exception:  # noqa: BLE001 - optional; never fails the run
        logger.warning("Final screenshot failed", exc_info=True, extra={"execution_id": rc.execution.id})


async def _close_session(
    db: AsyncSession, redis: Any, execution: Execution, session: BrowserSession, error: dict[str, Any] | None, *, keep: bool = False
) -> None:
    await db.refresh(session)
    ended = now_utc()
    session.status = BrowserSessionStatus.ERROR if error and error["code"].startswith("browser") else BrowserSessionStatus.CLOSED
    session.ended_at = ended
    session.takeover_by_id = None
    if error and error["code"].startswith("browser"):
        session.error = error["message"][:2000]
    if session.started_at:
        db.add(
            UsageRecord(
                workspace_id=execution.workspace_id,
                execution_id=execution.id,
                agent_id=execution.agent_id,
                kind=UsageKind.BROWSER_SECONDS,
                quantity=max(1, int((ended - session.started_at).total_seconds())),
            )
        )
    await db.commit()
    if keep:
        until = await kept.keep(db, redis, session)
        await emit_event(
            db, redis, execution.id, execution.workspace_id, EventType.BROWSER_DISCONNECTED,
            {"sessionId": str(session.id), "reason": "kept", "keptUntil": until.isoformat()},
        )
        return
    await emit_event(db, redis, execution.id, execution.workspace_id, EventType.BROWSER_DISCONNECTED, {"sessionId": str(session.id), "reason": error["code"] if error else "finished"})


async def _complete(db: AsyncSession, redis: Any, execution: Execution, state: AgentState, final: dict[str, Any]) -> str:
    fmt = final["format"]
    name, ctype = OUTPUT_FILENAMES.get(fmt, OUTPUT_FILENAMES["text"])
    storage = get_storage()
    data = final["content"].encode()
    key = make_key(execution.workspace_id, execution.id, name)
    await storage.put(key, data, ctype)
    db.add(
        ExecutionArtifact(
            workspace_id=execution.workspace_id, execution_id=execution.id, kind=ArtifactKind.OUTPUT, name=name, content_type=ctype,
            size_bytes=len(data), sha256=hashlib.sha256(data).hexdigest(), storage_backend=storage.name, storage_key=key, step=state.get("step"),
        )
    )
    output = {"format": fmt, "content": final["content"], "data": final.get("data"), "summary": final.get("summary")}
    ok = await sm.transition(db, execution, ExecutionStatus.COMPLETED, output=output, total_steps=state.get("step", 0))
    if not ok:
        await db.refresh(execution)
        return RunOutcome.CANCELLED if execution.status == ExecutionStatus.CANCELLED else RunOutcome.FAILED
    await emit_event(db, redis, execution.id, execution.workspace_id, EventType.EXECUTION_COMPLETED, {"summary": final.get("summary"), "outputFormat": fmt, "steps": state.get("step", 0)})
    return RunOutcome.COMPLETED


async def _fail(db: AsyncSession, redis: Any, execution: Execution, task: Task, error: dict[str, Any], *, cancelled: bool, requeue: Any) -> str:
    target = ExecutionStatus.CANCELLED if cancelled else ExecutionStatus.FAILED
    await add_log(db, execution.id, execution.workspace_id, f"{'Cancelled' if cancelled else 'Failed'}: {error['message']}", level=LogLevel.WARNING if cancelled else LogLevel.ERROR, source="system")
    if execution.status not in (ExecutionStatus.CANCELLED, ExecutionStatus.FAILED, ExecutionStatus.COMPLETED):
        await sm.transition(db, execution, target, error_code=error["code"][:64], error_message=error["message"][:5000])
    else:
        await db.commit()
    event = EventType.EXECUTION_CANCELLED if target == ExecutionStatus.CANCELLED else EventType.EXECUTION_FAILED
    await emit_event(db, redis, execution.id, execution.workspace_id, event, {"code": error["code"], "message": error["message"]})
    if not cancelled and error["code"] in RETRYABLE_CODES:
        await _maybe_auto_retry(db, redis, execution, task, requeue)
    return RunOutcome.CANCELLED if cancelled else RunOutcome.FAILED


async def _maybe_auto_retry(db: AsyncSession, redis: Any, execution: Execution, task: Task, requeue: Any) -> None:
    """Transient failures retry up to the task's maxRetries, with exponential backoff."""
    retry_index = int((execution.state or {}).get("autoRetryIndex", 0))
    if retry_index >= task.max_retries:
        return
    agent = await db.get(Agent, task.agent_id)
    if agent is None or agent.status in (AgentStatus.PAUSED, AgentStatus.ARCHIVED):
        return
    delay = min(600, 15 * (2**retry_index))
    new, _ = await create_execution(
        db, redis, workspace_id=execution.workspace_id, task=task, agent=agent, user_id=execution.created_by_id, trigger=ExecutionTrigger.RETRY,
        retry_of=execution, countdown=delay, enqueue=requeue is not None,
    )
    new.state = {"autoRetryIndex": retry_index + 1}
    await db.commit()
    await add_log(db, execution.id, execution.workspace_id, f"Transient failure: retry {retry_index + 1}/{task.max_retries} scheduled in {delay}s", source="system")
    await db.commit()


async def _update_agent_status(db: AsyncSession, agent: Agent) -> None:
    await db.refresh(agent)
    if agent.status != AgentStatus.ACTIVE:
        return
    running = await db.scalar(
        select(func.count())
        .select_from(Execution)
        .where(Execution.agent_id == agent.id, Execution.status.in_((ExecutionStatus.RUNNING, ExecutionStatus.PAUSED, ExecutionStatus.WAITING_FOR_APPROVAL)))
    )
    if not running:
        agent.status = AgentStatus.IDLE
        await db.commit()

