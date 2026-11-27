"""human: wait for approval / takeover before continuing."""

from __future__ import annotations

from typing import Any

from app.orchestration.context import RunContext
from app.orchestration.nodes.act import redact_args
from app.orchestration.state import AgentState


async def human(state: AgentState, rc: RunContext) -> dict[str, Any]:
    awaiting = state["awaiting"] or {}
    call = awaiting.get("call")
    details: dict[str, Any] = {}
    if call and call["name"] != "request_human_help":
        details = {"tool": call["name"], "arguments": redact_args(call["name"], call["arguments"])}
    decision = await rc.wait_for_human(awaiting.get("category", "help"), awaiting.get("reason", ""), details)

    # The user's own words (from the app), not page content: passed through as a reply.
    note = f' Their message: "{rc.human_note}"' if rc.human_note else ""
    messages = list(state["messages"])
    updates: dict[str, Any] = {"awaiting": None}
    if call is None:
        # Detected after an action (e.g. CAPTCHA): the tool call was already answered.
        messages.append({"role": "user", "content": f"A human handled the verification ({decision}).{note} Check the current page state before continuing."})
        updates |= {"messages": messages, "route": "next"}
    elif call["name"] == "request_human_help":
        messages.append({"role": "tool", "tool_call_id": call["id"], "content": f"A human responded ({decision}).{note} Check the current page state before continuing."})
        updates |= {"messages": messages, "route": "next", "current_call": None}
    elif decision == "approve":
        updates |= {"route": "act", "current_call": call}
    else:
        reason = "rejected" if decision == "reject" else "handled by a human directly"
        messages.append({"role": "tool", "tool_call_id": call["id"], "content": f"This action was {reason} and was not performed.{note} Choose another approach or finish."})
        updates |= {"messages": messages, "route": "next", "current_call": None}
    return updates
