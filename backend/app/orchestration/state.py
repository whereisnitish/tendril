"""LangGraph state for one agent execution, and the persisted snapshot shape."""

from __future__ import annotations

from typing import Any, TypedDict


class Usage(TypedDict):
    inputTokens: int | None
    outputTokens: int | None
    costUsd: float | None
    llmCalls: int


class AgentState(TypedDict, total=False):
    messages: list[dict[str, Any]]
    step: int
    browser_actions: int
    pending_calls: list[dict[str, Any]]
    current_call: dict[str, Any] | None
    current_url: str | None
    page_title: str | None
    tool_history: list[dict[str, Any]]
    usage: Usage
    final: dict[str, Any] | None
    error: dict[str, Any] | None
    no_tool_turns: int
    output_attempts: int
    recent_actions: list[str]
    #: Set by guard/observe when a human is needed: {"category", "reason", "call"}
    awaiting: dict[str, Any] | None
    #: Guard routing result for the current call: "act" | "human" | "next"
    route: str
    #: The model wrote tool calls / tool results as text since its last real browser action.
    fabricated: bool
    #: finish_task calls rejected because the claimed work never happened.
    finish_rejections: int


def initial_state() -> AgentState:
    return AgentState(
        messages=[],
        step=0,
        browser_actions=0,
        pending_calls=[],
        current_call=None,
        current_url=None,
        page_title=None,
        tool_history=[],
        usage=Usage(inputTokens=None, outputTokens=None, costUsd=None, llmCalls=0),
        final=None,
        error=None,
        no_tool_turns=0,
        output_attempts=0,
        recent_actions=[],
        awaiting=None,
        route="next",
        fabricated=False,
        finish_rejections=0,
    )


def add_usage(usage: Usage, input_tokens: int | None, output_tokens: int | None, cost: float | None) -> Usage:
    """Sum only what providers reported; unknown stays None (never estimated)."""

    def _add(a: Any, b: Any) -> Any:
        if b is None:
            return a
        return (a or 0) + b

    return Usage(
        inputTokens=_add(usage["inputTokens"], input_tokens),
        outputTokens=_add(usage["outputTokens"], output_tokens),
        costUsd=_add(usage["costUsd"], cost),
        llmCalls=usage["llmCalls"] + 1,
    )


def snapshot(state: AgentState, *, max_steps: int, current_action: str | None = None, extra: dict[str, Any] | None = None) -> dict[str, Any]:
    """Persisted in `executions.state` after every step (no page content, no secrets)."""
    return {
        "step": state.get("step", 0),
        "browserActions": state.get("browser_actions", 0),
        "currentUrl": state.get("current_url"),
        "pageTitle": state.get("page_title"),
        "currentAction": current_action,
        "toolHistory": state.get("tool_history", [])[-50:],
        "usage": state.get("usage"),
        "error": state.get("error"),
        "awaiting": {k: v for k, v in (state.get("awaiting") or {}).items() if k != "call"} or None,
        "progress": {"step": state.get("step", 0), "maxSteps": max_steps},
        **(extra or {}),
    }
