"""LangGraph definition of the agent loop.

    START → think ─(tool calls)→ guard ─(allowed)→ act ─→ think …
              │                    │ (needs human)        │ (CAPTCHA)
              │                    └→ human ─(approved)→ act
              │                    (blocked/answered) → guard (more calls) | think
              └─(finished / limit / error) → END

The node functions live in `orchestration/nodes/`. Final persistence happens in
`runner.py` after the graph returns.
"""

from __future__ import annotations

from typing import Any

from langgraph.graph import END, START, StateGraph

from app.orchestration.context import RunContext
from app.orchestration.nodes.act import act
from app.orchestration.nodes.guard import guard
from app.orchestration.nodes.human import human
from app.orchestration.nodes.think import think
from app.orchestration.state import AgentState


def _done(state: AgentState) -> bool:
    return bool(state.get("error") or state.get("final"))


def after_think(state: AgentState) -> str:
    if _done(state):
        return END
    return "guard" if state.get("pending_calls") else "think"


def after_guard(state: AgentState) -> str:
    if _done(state):
        return END
    route = state.get("route")
    if route == "act":
        return "act"
    if route == "human":
        return "human"
    return "guard" if state.get("pending_calls") else "think"


def after_act(state: AgentState) -> str:
    if state.get("error"):
        return END
    if state.get("awaiting"):
        return "human"
    return "guard" if state.get("pending_calls") else "think"


def after_human(state: AgentState) -> str:
    if state.get("route") == "act":
        return "act"
    return "guard" if state.get("pending_calls") else "think"


def build_graph(rc: RunContext) -> Any:
    async def think_node(state: AgentState) -> dict[str, Any]:
        return await think(state, rc)

    async def guard_node(state: AgentState) -> dict[str, Any]:
        return await guard(state, rc)

    async def act_node(state: AgentState) -> dict[str, Any]:
        return await act(state, rc)

    async def human_node(state: AgentState) -> dict[str, Any]:
        return await human(state, rc)

    g = StateGraph(AgentState)
    g.add_node("think", think_node)
    g.add_node("guard", guard_node)
    g.add_node("act", act_node)
    g.add_node("human", human_node)
    g.add_edge(START, "think")
    g.add_conditional_edges("think", after_think, ["guard", "think", END])
    g.add_conditional_edges("guard", after_guard, ["act", "human", "guard", "think", END])
    g.add_conditional_edges("act", after_act, ["human", "guard", "think", END])
    g.add_conditional_edges("human", after_human, ["act", "guard", "think"])
    return g.compile()


def recursion_limit(max_steps: int) -> int:
    # Each step is think + (guard + act [+ human]) per tool call.
    return max_steps * 12 + 50
