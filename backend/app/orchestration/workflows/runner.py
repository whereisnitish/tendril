"""Workflow orchestration on LangGraph.

One graph node per workflow node. A router sends the run to the next queued
node until the queue is empty or the run fails/is cancelled. Each node runs as a
normal execution (own task row, own isolated browser session) awaited
in-process, so the workflow job owns the event loop.

Data moves between agents only through declared input mappings and explicit
delegation output (`{"delegateTo": "<key>", "input": {...}}`) — never through
shared free-form state.
"""

from __future__ import annotations

import logging
import uuid
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.redis import create_redis
from app.core.security import now_utc
from app.db.enums import ExecutionTrigger, TaskStatus, WorkflowEdgeKind, WorkflowExecutionStatus
from app.db.models import Agent, Execution, Task, TaskInput, Workflow, WorkflowExecution, WorkflowNode
from app.db.session import session_scope
from app.orchestration.runner import run_execution
from app.orchestration.workflows.paths import as_input_value, evaluate, resolve_inputs
from app.schemas.workflows import WorkflowConfig
from app.services.executions.service import create_execution, ensure_agent_runnable
from app.services.workflows.events import publish_workflow_event
from app.websocket.events import EventType

logger = logging.getLogger(__name__)


class WorkflowState(TypedDict):
    queue: list[str]
    results: dict[str, Any]
    path: list[str]
    runs: int
    status: str  # running | completed | failed | cancelled
    error: str | None
    delegated: dict[str, dict[str, Any]]


def _graph_name(key: str) -> str:
    return f"wfnode_{key}"


class WorkflowRun:
    def __init__(self, db: AsyncSession, redis: Any, run: WorkflowExecution, workflow: Workflow) -> None:
        self.db = db
        self.redis = redis
        self.run = run
        self.workflow = workflow
        self.config = WorkflowConfig.model_validate(workflow.config or {})
        self.nodes: dict[str, WorkflowNode] = {n.key: n for n in workflow.nodes}
        key_of = {n.id: n.key for n in workflow.nodes}
        self.out_edges: dict[str, list[dict[str, Any]]] = {k: [] for k in self.nodes}
        incoming: set[str] = set()
        for e in workflow.edges:
            self.out_edges[key_of[e.source_node_id]].append({"target": key_of[e.target_node_id], "kind": e.kind, "condition": e.condition})
            incoming.add(key_of[e.target_node_id])
        self.entry = next(k for k in self.nodes if k not in incoming)

    async def event(self, event: str, data: dict[str, Any]) -> None:
        await publish_workflow_event(self.redis, self.run.workspace_id, self.run.id, event, {"workflowId": str(self.workflow.id), **data})

    async def cancelled(self) -> bool:
        status = await self.db.scalar(select(WorkflowExecution.status).where(WorkflowExecution.id == self.run.id))
        return status == WorkflowExecutionStatus.CANCELLED

    async def _node_task(self, node: WorkflowNode, inputs: dict[str, Any]) -> Task:
        """The task row a node runs as (one per workflow node, reused across runs)."""
        key = f"wf-node:{node.id}"
        task = await self.db.scalar(select(Task).where(Task.workspace_id == self.run.workspace_id, Task.idempotency_key == key))
        if task is None:
            task = Task(
                workspace_id=self.run.workspace_id,
                agent_id=node.agent_id,
                created_by_id=self.run.created_by_id,
                idempotency_key=key,
                inputs=[],
                instructions=node.instructions,
                name="",
            )
            self.db.add(task)
        task.name = f"{self.workflow.name} › {node.name}"[:200]
        task.description = f"Created by workflow '{self.workflow.name}' (node '{node.key}')."
        task.agent_id = node.agent_id
        task.instructions = node.instructions
        task.target_url = node.target_url
        task.output_format = node.output_format
        task.output_schema = node.output_schema
        task.timeout_seconds = node.timeout_seconds
        task.max_retries = 0
        task.status = TaskStatus.DRAFT
        task.inputs.clear()
        await self.db.flush()
        task.inputs.extend(TaskInput(key=k, value=as_input_value(v), position=i) for i, (k, v) in enumerate(inputs.items()))
        await self.db.flush()
        return task

    async def persist(self, state: WorkflowState, current: str | None) -> None:
        await self.db.execute(
            update(WorkflowExecution)
            .where(WorkflowExecution.id == self.run.id)
            .values(node_results=state["results"], path=state["path"], current_node_key=current)
        )
        await self.db.commit()

    async def run_node(self, key: str, state: WorkflowState) -> dict[str, Any]:
        queue = list(state["queue"])
        if queue and queue[0] == key:
            queue.pop(0)
        if await self.cancelled():
            return {"queue": [], "status": "cancelled", "error": "Cancelled by user"}
        if state["runs"] >= self.config.max_node_runs:
            return {"queue": [], "status": "failed", "error": f"Reached the maximum of {self.config.max_node_runs} node runs"}

        node = self.nodes[key]
        inputs = resolve_inputs(node.input_mapping or {}, self.run.input or {}, state["results"])
        inputs.update(state["delegated"].get(key, {}))
        agent = await self.db.get(Agent, node.agent_id)
        result: dict[str, Any]
        execution_id: uuid.UUID | None = None
        try:
            if agent is None:
                raise LookupError("agent missing")
            await ensure_agent_runnable(self.db, agent)
            task = await self._node_task(node, inputs)
            execution, _ = await create_execution(
                self.db, self.redis, workspace_id=self.run.workspace_id, task=task, agent=agent, user_id=self.run.created_by_id,
                trigger=ExecutionTrigger.WORKFLOW, workflow_execution_id=self.run.id, workflow_node_id=node.id, enqueue=False,
            )
            execution_id = execution.id
            await self.persist(state, key)
            await self.event(EventType.WORKFLOW_NODE_STARTED, {"node": key, "executionId": str(execution.id)})
            await run_execution(execution.id)
            finished = await self.db.get(Execution, execution.id)
            await self.db.refresh(finished)
            result = {
                "executionId": str(execution.id),
                "status": finished.status.value,
                "output": finished.output,
                "error": finished.error_message,
            }
        except Exception as exc:  # noqa: BLE001 - node failure is a workflow outcome, logged
            logger.warning("Workflow node %s could not run: %s", key, exc)
            result = {"executionId": str(execution_id) if execution_id else None, "status": "failed", "output": None, "error": getattr(exc, "message", None) or str(exc) or type(exc).__name__}

        results = {**state["results"], key: result}
        path = [*state["path"], key]
        updates: dict[str, Any] = {"results": results, "path": path, "runs": state["runs"] + 1}
        await self.persist({**state, **updates}, None)  # type: ignore[typeddict-item]
        await self.event(EventType.WORKFLOW_NODE_COMPLETED, {"node": key, "status": result["status"], "executionId": result["executionId"]})

        if await self.cancelled():
            return updates | {"queue": [], "status": "cancelled", "error": "Cancelled by user"}

        visited = set(path)
        delegated = dict(state["delegated"])
        edges = self.out_edges[key]
        if result["status"] != "completed":
            if self.config.stop_on_failure:
                return updates | {"queue": [], "status": "failed", "error": f"Node '{key}' {result['status']}: {result['error'] or 'no details'}"}
            routes = [e["target"] for e in edges if e["kind"] == WorkflowEdgeKind.CONDITIONAL and evaluate(e["condition"], result)]
            if not routes:
                return updates | {"queue": [], "status": "failed", "error": f"Node '{key}' {result['status']} and has no failure route"}
            nxt = routes
        else:
            data = (result.get("output") or {}).get("data")
            target = data.get("delegateTo") if isinstance(data, dict) else None
            if target is not None:
                allowed = {e["target"] for e in edges if e["kind"] == WorkflowEdgeKind.DELEGATION}
                if target not in allowed:
                    return updates | {"queue": [], "status": "failed", "error": f"Node '{key}' delegated to '{target}', which is not an allowed delegation target"}
                payload = data.get("input") if isinstance(data.get("input"), dict) else {}
                delegated[target] = {k: v for k, v in payload.items() if isinstance(k, str) and k.isidentifier()}
                nxt = [target]
            else:
                nxt = [
                    e["target"]
                    for e in edges
                    if e["kind"] == WorkflowEdgeKind.SEQUENTIAL or (e["kind"] == WorkflowEdgeKind.CONDITIONAL and evaluate(e["condition"], result))
                ]
        for t in nxt:
            if t not in visited and t not in queue:
                queue.append(t)
        return updates | {"queue": queue, "delegated": delegated}

    def build(self) -> Any:
        g = StateGraph(WorkflowState)
        names = [_graph_name(k) for k in self.nodes]

        def route(state: WorkflowState) -> str:
            if state["status"] != "running" or not state["queue"]:
                return END
            return _graph_name(state["queue"][0])

        for key in self.nodes:

            async def node_fn(state: WorkflowState, _key: str = key) -> dict[str, Any]:
                return await self.run_node(_key, state)

            g.add_node(_graph_name(key), node_fn)
            g.add_conditional_edges(_graph_name(key), route, [*names, END])
        g.add_conditional_edges(START, route, [*names, END])
        return g.compile()


async def run_workflow_execution(run_id: uuid.UUID) -> str:
    """Claim a queued workflow run and execute it. Returns the final status."""
    redis = create_redis()
    try:
        async with session_scope() as db:
            claimed = await db.execute(
                update(WorkflowExecution)
                .where(WorkflowExecution.id == run_id, WorkflowExecution.status == WorkflowExecutionStatus.QUEUED)
                .values(status=WorkflowExecutionStatus.RUNNING, started_at=now_utc())
                .returning(WorkflowExecution.id)
            )
            if claimed.scalar_one_or_none() is None:
                await db.rollback()
                return "skipped"
            await db.commit()
            run = await db.get(WorkflowExecution, run_id)
            workflow = await db.get(Workflow, run.workflow_id)
            assert run is not None and workflow is not None
            wr = WorkflowRun(db, redis, run, workflow)
            await wr.event(EventType.WORKFLOW_STARTED, {"entry": wr.entry})
            state: WorkflowState = {"queue": [wr.entry], "results": {}, "path": [], "runs": 0, "status": "running", "error": None, "delegated": {}}
            try:
                state = await wr.build().ainvoke(state, config={"recursion_limit": wr.config.max_node_runs + 10})
            except Exception as exc:  # noqa: BLE001 - recorded on the run, with traceback in logs
                logger.exception("Workflow run crashed", extra={"workflow_execution_id": str(run_id)})
                state = {**state, "status": "failed", "error": f"Unexpected error: {type(exc).__name__}"}
            status = state["status"] if state["status"] != "running" else "completed"
            final = WorkflowExecutionStatus(status)
            done = await db.execute(
                update(WorkflowExecution)
                .where(WorkflowExecution.id == run_id, WorkflowExecution.status == WorkflowExecutionStatus.RUNNING)
                .values(status=final, completed_at=now_utc(), error_message=state.get("error"), current_node_key=None, node_results=state["results"], path=state["path"])
                .returning(WorkflowExecution.id)
            )
            await db.commit()
            if done.scalar_one_or_none() is None:
                # Cancelled by a user while running; keep their status.
                return WorkflowExecutionStatus.CANCELLED.value
            event = {"completed": EventType.WORKFLOW_COMPLETED, "failed": EventType.WORKFLOW_FAILED, "cancelled": EventType.WORKFLOW_CANCELLED}[status]
            await wr.event(event, {"path": state["path"], "error": state.get("error")})
            return status
    finally:
        await redis.aclose()
