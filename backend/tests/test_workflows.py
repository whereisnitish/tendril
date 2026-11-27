"""Multi-agent workflow tests: definition validation, API, and orchestration
with the scripted LLM and the fake browser (real Postgres/Redis)."""

from __future__ import annotations

import asyncio
import uuid

import pytest

from app.browser.manager import set_runtime_factory
from app.db.models import WorkflowExecution
from app.db.session import get_sessionmaker
from app.orchestration.workflows.paths import MISSING, evaluate, lookup, resolve_inputs
from app.orchestration.workflows.runner import run_workflow_execution
from app.services.executions import service as execution_service
from app.services.llm.client import set_llm_client
from app.services.workflows import service as workflow_service
from tests.fake_browser import FakeBrowser
from tests.fakes import FakeLLM, auth_error, reply, tool_call
from tests.helpers import make_agent, make_credential


@pytest.fixture(autouse=True)
def no_broker(monkeypatch):
    queued: list[str] = []
    monkeypatch.setattr(execution_service, "enqueue_execution", lambda eid, countdown=None: f"celery-{eid}")
    monkeypatch.setattr(workflow_service, "enqueue_workflow", lambda rid: queued.append(str(rid)) or f"celery-{rid}")
    return queued


@pytest.fixture
def browser():
    FakeBrowser.instances.clear()
    set_runtime_factory(FakeBrowser)
    yield FakeBrowser.instances
    set_runtime_factory(None)


@pytest.fixture
def llm():
    fake = FakeLLM()
    set_llm_client(fake)
    yield fake
    set_llm_client(None)


def node(key: str, agent_id: str, instructions: str = "Do the step.", **kw) -> dict:  # noqa: ANN003
    return {"key": key, "name": key.title(), "agentId": agent_id, "instructions": instructions, **kw}


async def setup_agent(s) -> str:  # noqa: ANN001
    cred = await make_credential(s)
    return (await make_agent(s, cred["id"]))["id"]


async def create_wf(s, nodes: list[dict], edges: list[dict], **kw) -> dict:  # noqa: ANN001, ANN003
    r = await s.post("/api/v1/workflows", json={"name": "Lead pipeline", "nodes": nodes, "edges": edges, **kw})
    assert r.status_code == 201, r.text
    return r.json()


async def start_run(s, wf_id: str, run_input: dict | None = None, **headers) -> dict:  # noqa: ANN001, ANN003
    r = await s.post(f"/api/v1/workflows/{wf_id}/run", json={"input": run_input or {}}, headers=headers)
    assert r.status_code in (200, 202), r.text
    return r.json()


async def load_run(run_id: str) -> WorkflowExecution:
    async with get_sessionmaker()() as db:
        return await db.get(WorkflowExecution, uuid.UUID(run_id))


def user_messages(llm: FakeLLM) -> list[str]:
    return [m["content"] for call in llm.calls for m in call["messages"] if m["role"] == "user"]


def finish(output, summary: str = "done"):  # noqa: ANN001, ANN201
    return reply(None, tool_call("finish_task", output=output, summary=summary))


# ----------------------------------------------------------------- unit level


def test_paths_and_conditions() -> None:
    result = {"status": "completed", "output": {"data": {"count": 3, "items": [{"name": "A"}]}, "content": "x"}}
    assert lookup(result, "$.output.data.items.0.name") == "A"
    assert lookup(result, "$.output.data.nope") is MISSING
    assert evaluate({"path": "$.output.data.count", "op": "gt", "value": 2}, result)
    assert not evaluate({"path": "$.output.data.count", "op": "lt", "value": 2}, result)
    assert evaluate({"path": "$.status", "op": "eq", "value": "completed"}, result)
    assert evaluate({"path": "$.output.data.missing", "op": "not_exists"}, result)
    assert evaluate({"path": "$.output.content", "op": "contains", "value": "x"}, result)
    mapped = resolve_inputs({"n": "$.nodes.a.output.data.count", "q": "$.input.query", "lit": "fixed", "gone": "$.input.none"}, {"query": "shoes"}, {"a": result})
    assert mapped == {"n": 3, "q": "shoes", "lit": "fixed"}


# ----------------------------------------------------------------- validation


async def test_definition_validation(register) -> None:
    s = await register("Val Owner")
    a = await setup_agent(s)
    cases = [
        ([node("a", a), node("b", a), node("c", a)], [{"source": "a", "target": "b"}, {"source": "b", "target": "c"}, {"source": "c", "target": "b"}], "cycle"),
        ([node("a", a), node("b", a)], [{"source": "a", "target": "zzz"}], "unknown node"),
        ([node("a", a), node("b", a)], [], "exactly one entry"),
        ([node("a", a), node("b", a)], [{"source": "a", "target": "b", "kind": "conditional"}], "needs a condition"),
        ([node("a", a), node("b", a)], [{"source": "a", "target": "b", "kind": "conditional", "condition": {"path": "$.nodes.x", "op": "eq"}}], "condition path"),
        ([node("a", a), node("a", a)], [], "unique"),
        ([node("a", a), node("b", a, inputMapping={"x": "$.nodes.ghost.output.data"})], [{"source": "a", "target": "b"}], "unknown node 'ghost'"),
        ([node("a", a, targetUrl="http://169.254.169.254/")], [], "not allowed"),
    ]
    for nodes, edges, message in cases:
        r = await s.post("/api/v1/workflows", json={"name": "Bad", "nodes": nodes, "edges": edges})
        assert r.status_code == 422, (message, r.text)
        assert message in r.text, (message, r.text)


# ----------------------------------------------------------------- CRUD / API


async def test_crud_duplicate_archive_and_isolation(register) -> None:
    alice = await register("Alice Owner")
    bob = await register("Bob Owner")
    a = await setup_agent(alice)
    wf = await create_wf(alice, [node("a", a), node("b", a)], [{"source": "a", "target": "b"}], description="Finds leads")
    assert wf["status"] == "active" and [n["key"] for n in wf["nodes"]] == ["a", "b"]
    assert wf["edges"] == [{"source": "a", "target": "b", "kind": "sequential", "condition": None}]
    assert wf["config"] == {"stopOnFailure": True, "maxNodeRuns": 20}

    r = await alice.patch(f"/api/v1/workflows/{wf['id']}", json={"nodes": [node("x", a), node("y", a), node("z", a)], "edges": [{"source": "x", "target": "y"}, {"source": "y", "target": "z"}]})
    assert r.status_code == 200 and [n["key"] for n in r.json()["nodes"]] == ["x", "y", "z"] and len(r.json()["edges"]) == 2
    assert (await alice.patch(f"/api/v1/workflows/{wf['id']}", json={"nodes": [node("x", a)]})).status_code == 422  # nodes without edges

    copy = (await alice.post(f"/api/v1/workflows/{wf['id']}/duplicate")).json()
    assert copy["name"].endswith("(copy)") and copy["status"] == "draft" and len(copy["edges"]) == 2
    page = (await alice.get("/api/v1/workflows", params={"search": "copy"})).json()
    assert page["total"] == 1

    # Cross-workspace: invisible and unusable.
    for method, url, body in [
        ("get", f"/api/v1/workflows/{wf['id']}", None),
        ("patch", f"/api/v1/workflows/{wf['id']}", {"name": "stolen"}),
        ("delete", f"/api/v1/workflows/{wf['id']}", None),
        ("post", f"/api/v1/workflows/{wf['id']}/run", {"input": {}}),
        ("get", f"/api/v1/workflows/{wf['id']}/runs", None),
    ]:
        r = await getattr(bob, method)(url, **({"json": body} if body is not None else {}))
        assert r.status_code == 404, (method, url, r.status_code)
    r = await bob.post("/api/v1/workflows", json={"name": "x", "nodes": [node("a", a)], "edges": []})
    assert r.status_code == 404  # can't use Alice's agent
    assert (await bob.get("/api/v1/workflows")).json()["total"] == 0

    assert (await alice.delete(f"/api/v1/workflows/{wf['id']}")).status_code == 204
    assert (await alice.get("/api/v1/workflows")).json()["total"] == 1
    assert (await alice.post(f"/api/v1/workflows/{wf['id']}/run", json={})).status_code == 409


async def test_run_is_idempotent_validates_input_and_blocks_edits(register, no_broker) -> None:
    s = await register("Idem Owner")
    a = await setup_agent(s)
    schema = {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}
    wf = await create_wf(s, [node("a", a)], [], inputSchema=schema)
    r = await s.post(f"/api/v1/workflows/{wf['id']}/run", json={"input": {}})
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_workflow_input"
    first = await start_run(s, wf["id"], {"query": "shoes"}, **{"Idempotency-Key": "wf-run-0001"})
    again = await s.post(f"/api/v1/workflows/{wf['id']}/run", json={"input": {"query": "shoes"}}, headers={"Idempotency-Key": "wf-run-0001"})
    assert again.status_code == 200 and again.json()["id"] == first["id"] and first["status"] == "queued"
    assert no_broker == [first["id"]]
    # Definition can't change while a run is active.
    assert (await s.patch(f"/api/v1/workflows/{wf['id']}", json={"name": "Renamed"})).status_code == 409
    runs = (await s.get(f"/api/v1/workflows/{wf['id']}/runs")).json()
    assert runs["total"] == 1
    assert (await s.get(f"/api/v1/workflows/{wf['id']}")).json()["runCount"] == 1


# ----------------------------------------------------------------- orchestration


async def test_sequential_run_passes_structured_output_via_mapping(register, browser, llm) -> None:
    s = await register("Seq Owner")
    a = await setup_agent(s)
    wf = await create_wf(
        s,
        [
            node("research", a, "Find one company for {{query}}.", inputMapping={"query": "$.input.query"}),
            node("scrape", a, "Scrape the website of {{company}} ({{site}}).", inputMapping={"company": "$.nodes.research.output.data.company", "site": "$.nodes.research.output.data.site"}),
            node("export", a, "Export: {{rows}}", inputMapping={"rows": "$.nodes.scrape.output.data.rows"}, outputFormat="text"),
        ],
        [{"source": "research", "target": "scrape"}, {"source": "scrape", "target": "export"}],
    )
    run = await start_run(s, wf["id"], {"query": "CRM startups"})
    llm.script = [
        finish({"company": "Acme Robotics", "site": "acme.example"}),
        finish({"rows": [{"email": "hi@acme.example"}]}),
        finish("exported 1 row"),
    ]
    assert await run_workflow_execution(uuid.UUID(run["id"])) == "completed"

    msgs = user_messages(llm)
    assert any("Find one company for CRM startups." in m for m in msgs)
    assert any("Scrape the website of Acme Robotics (acme.example)." in m for m in msgs)
    assert any('Export: [{"email": "hi@acme.example"}]' in m for m in msgs)

    detail = (await s.get(f"/api/v1/workflows/runs/{run['id']}")).json()
    assert detail["status"] == "completed" and detail["path"] == ["research", "scrape", "export"]
    assert detail["nodeResults"]["scrape"]["output"]["data"] == {"rows": [{"email": "hi@acme.example"}]}
    assert len(detail["executions"]) == 3 and {e["trigger"] for e in detail["executions"]} == {"workflow"}
    assert all(e["workflowExecutionId"] == run["id"] for e in detail["executions"])
    assert len(browser) == 3 and all(b.stopped for b in browser)  # one isolated browser per node

    # A second run reuses each node's task row and keeps history separate.
    run2 = await start_run(s, wf["id"], {"query": "fintech"})
    llm.script = [finish({"company": "B", "site": "b.example"}), finish({"rows": []}), finish("none")]
    assert await run_workflow_execution(uuid.UUID(run2["id"])) == "completed"
    tasks = (await s.get("/api/v1/tasks", params={"search": "Lead pipeline"})).json()
    assert tasks["total"] == 3


async def test_conditional_branch(register, browser, llm) -> None:
    s = await register("Cond Owner")
    a = await setup_agent(s)
    wf = await create_wf(
        s,
        [node("check", a), node("found", a), node("empty", a, outputFormat="text")],
        [
            {"source": "check", "target": "found", "kind": "conditional", "condition": {"path": "$.output.data.count", "op": "gt", "value": 0}},
            {"source": "check", "target": "empty", "kind": "conditional", "condition": {"path": "$.output.data.count", "op": "eq", "value": 0}},
        ],
    )
    run = await start_run(s, wf["id"])
    llm.script = [finish({"count": 0}), finish("nothing to do")]
    assert await run_workflow_execution(uuid.UUID(run["id"])) == "completed"
    assert (await load_run(run["id"])).path == ["check", "empty"]


async def test_delegation_choice_and_invalid_target(register, browser, llm) -> None:
    s = await register("Del Owner")
    a = await setup_agent(s)
    nodes = [node("router", a), node("pricing", a, "Pricing about {{topic}}", outputFormat="text"), node("support", a, outputFormat="text"), node("other", a, outputFormat="text")]
    edges = [
        {"source": "router", "target": "pricing", "kind": "delegation"},
        {"source": "router", "target": "support", "kind": "delegation"},
        {"source": "pricing", "target": "other", "kind": "conditional", "condition": {"path": "$.status", "op": "eq", "value": "failed"}},
    ]
    wf = await create_wf(s, nodes, edges, config={"stopOnFailure": False, "maxNodeRuns": 5})
    run = await start_run(s, wf["id"])
    llm.script = [finish({"delegateTo": "pricing", "input": {"topic": "enterprise plans"}}), finish("priced")]
    assert await run_workflow_execution(uuid.UUID(run["id"])) == "completed"
    assert (await load_run(run["id"])).path == ["router", "pricing"]
    assert any("Pricing about enterprise plans" in m for m in user_messages(llm))

    run = await start_run(s, wf["id"])
    llm.script = [finish({"delegateTo": "other"})]  # not a delegation target of "router"
    assert await run_workflow_execution(uuid.UUID(run["id"])) == "failed"
    assert "not an allowed delegation target" in (await load_run(run["id"])).error_message


async def test_stop_on_failure_and_failure_route(register, browser, llm) -> None:
    s = await register("Fail Owner")
    a = await setup_agent(s)
    nodes = [node("a", a), node("b", a), node("fallback", a, outputFormat="text")]
    edges = [
        {"source": "a", "target": "b"},
        {"source": "a", "target": "fallback", "kind": "conditional", "condition": {"path": "$.status", "op": "eq", "value": "failed"}},
    ]
    strict = await create_wf(s, nodes, edges)
    run = await start_run(s, strict["id"])
    llm.script = [auth_error()]
    assert await run_workflow_execution(uuid.UUID(run["id"])) == "failed"
    record = await load_run(run["id"])
    assert record.path == ["a"] and "Node 'a' failed" in record.error_message

    lenient = await create_wf(s, nodes, edges, config={"stopOnFailure": False, "maxNodeRuns": 10})
    run = await start_run(s, lenient["id"])
    llm.script = [auth_error(), finish("recovered")]
    assert await run_workflow_execution(uuid.UUID(run["id"])) == "completed"
    assert (await load_run(run["id"])).path == ["a", "fallback"]  # b is not run after a failure


async def test_max_node_runs(register, browser, llm) -> None:
    s = await register("Max Owner")
    a = await setup_agent(s)
    wf = await create_wf(s, [node("a", a), node("b", a)], [{"source": "a", "target": "b"}], config={"stopOnFailure": True, "maxNodeRuns": 1})
    run = await start_run(s, wf["id"])
    llm.script = [finish({"ok": True})]
    assert await run_workflow_execution(uuid.UUID(run["id"])) == "failed"
    assert "maximum of 1 node runs" in (await load_run(run["id"])).error_message


async def test_cancel_between_nodes(register, browser, llm) -> None:
    s = await register("Cancel Owner")
    a = await setup_agent(s)
    wf = await create_wf(s, [node("a", a), node("b", a)], [{"source": "a", "target": "b"}])
    run = await start_run(s, wf["id"])
    gate = asyncio.Event()

    async def slow(messages):  # noqa: ANN001, ANN202
        await gate.wait()
        return finish({"ok": True})

    llm.script = [slow, finish({"ok": True})]
    task = asyncio.create_task(run_workflow_execution(uuid.UUID(run["id"])))
    try:
        for _ in range(100):
            if (await load_run(run["id"])).current_node_key == "a":
                break
            await asyncio.sleep(0.1)
        r = await s.post(f"/api/v1/workflows/runs/{run['id']}/cancel")
        assert r.status_code == 202 and r.json()["status"] == "cancelled"
        gate.set()
        assert await asyncio.wait_for(task, 20) == "cancelled"
    finally:
        gate.set()
        if not task.done():
            task.cancel()
    record = await load_run(run["id"])
    assert record.status.value == "cancelled" and "b" not in record.path
    # Cancelling again is an invalid transition.
    assert (await s.post(f"/api/v1/workflows/runs/{run['id']}/cancel")).status_code == 409


async def test_run_is_claimed_once(register, browser, llm) -> None:
    s = await register("Once Owner")
    a = await setup_agent(s)
    wf = await create_wf(s, [node("a", a)], [])
    run = await start_run(s, wf["id"])
    llm.script = [finish({"ok": True})]
    assert await run_workflow_execution(uuid.UUID(run["id"])) == "completed"
    assert await run_workflow_execution(uuid.UUID(run["id"])) == "skipped"
