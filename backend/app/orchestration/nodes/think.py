"""think: ask the model for the next action (or to finish)."""

from __future__ import annotations

import re
from typing import Any

from app.db.enums import LogLevel
from app.orchestration.context import RunContext
from app.orchestration.prompts import compact_history
from app.orchestration.state import AgentState, add_usage
from app.websocket.events import EventType

MAX_NO_TOOL_TURNS = 3
NUDGE = "You must respond by calling one of the available tools. If the task is complete, call finish_task."

# Some models write tool calls (and even invent their results) as plain text instead of calling
# tools. Nothing runs in that case, so the model must be told, or it reports work it never did.
_TEXT_TOOL_CALL = re.compile(r"\b(?:browser_[a-z_]+|finish_task|request_human_help)\s*\(|\"name\"\s*:\s*\"browser_[a-z_]+\"", re.I)
_FAKE_RESULT = re.compile(r"<untrusted_page_content|###\s*Page state|-\s*Page URL:", re.I)


def fabricated_text(content: str | None) -> int | None:
    """Where a text-only tool call or an invented tool result starts in `content`, if anywhere."""
    if not content:
        return None
    hits = [m.start() for m in (_TEXT_TOOL_CALL.search(content), _FAKE_RESULT.search(content)) if m]
    return min(hits) if hits else None


def fabrication_notice(current_url: str | None) -> str:
    where = current_url or "about:blank"
    return (
        "Nothing happened: you wrote a tool call as text instead of calling the tool, and any page content you "
        f"wrote yourself is not real. The browser is actually on {where}. Call the tool now through the "
        "tool-calling interface, and only report what tool results show."
    )


def _limit_error(state: AgentState, rc: RunContext) -> dict[str, Any] | None:
    if state["step"] >= rc.limits.max_steps:
        return {"code": "max_steps_reached", "message": f"Reached the maximum of {rc.limits.max_steps} steps before finishing"}
    if rc.time_left() <= 0:
        return {"code": "execution_timeout", "message": "The execution exceeded its time limit"}
    budget = rc.limits.max_token_budget
    usage = state["usage"]
    used = (usage["inputTokens"] or 0) + (usage["outputTokens"] or 0)
    if budget and used >= budget:
        return {"code": "token_budget_exceeded", "message": f"Used {used} tokens; the budget is {budget}"}
    return None


async def think(state: AgentState, rc: RunContext) -> dict[str, Any]:
    await rc.checkpoint()
    if error := _limit_error(state, rc):
        await rc.emit(EventType.AGENT_ERROR, error)
        return {"error": error}

    step = state["step"] + 1
    await rc.emit(EventType.AGENT_THINKING, {"step": step})
    response = await rc.llm.complete(
        rc.model,
        compact_history(state["messages"]),
        tools=rc.tool_schemas,
        temperature=rc.agent.temperature,
        max_tokens=rc.agent.max_tokens,
        timeout=max(10.0, min(float(rc.settings.llm_call_timeout_seconds), rc.time_left())),
    )
    await rc.record_llm_usage(response)
    usage = add_usage(state["usage"], response.input_tokens, response.output_tokens, response.cost_usd)
    messages = [*state["messages"], response.message]

    fake_at = None if response.tool_calls else fabricated_text(response.content)
    if fake_at is not None:
        # Keep the model's reasoning, drop the invented call/result so it can't be read back as fact.
        kept_text = (response.content or "")[:fake_at].rstrip(" \n[`(") or "(tool call written as text)"
        messages[-1] = {**response.message, "content": kept_text}
        await rc.log("The model wrote a tool call as text instead of calling the tool; nothing ran", LogLevel.WARNING, "system")
        await rc.emit(EventType.AGENT_THINKING, {"step": step, "thought": kept_text[:2000]})
    elif response.content:
        await rc.log(response.content[:4000], LogLevel.INFO, "agent")
        await rc.emit(EventType.AGENT_THINKING, {"step": step, "thought": response.content[:2000]})

    updates: dict[str, Any] = {"step": step, "usage": usage}
    if fake_at is not None:
        updates["fabricated"] = True
    if response.tool_calls:
        updates |= {
            "messages": messages,
            "pending_calls": [{"id": c.id, "name": c.name, "arguments": c.arguments} for c in response.tool_calls],
            "no_tool_turns": 0,
        }
    else:
        misses = state["no_tool_turns"] + 1
        if misses >= MAX_NO_TOOL_TURNS:
            error = {"code": "no_progress", "message": "The model stopped calling tools without finishing the task"}
            await rc.emit(EventType.AGENT_ERROR, error)
            updates |= {"messages": messages, "error": error}
        else:
            nudge = fabrication_notice(state.get("current_url")) if fake_at is not None else NUDGE
            updates |= {"messages": [*messages, {"role": "user", "content": nudge}], "pending_calls": [], "no_tool_turns": misses}
    await rc.persist({**state, **updates}, current_action="thinking")  # type: ignore[typeddict-item]
    return updates
