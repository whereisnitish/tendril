"""guard: enforce permissions, URL policy, limits and approvals for the next tool call.

Nothing here trusts the model: a call that isn't allowed is answered with an
error message and never reaches the browser.
"""

from __future__ import annotations

from typing import Any

from app.browser.security import check_navigation, sensitive_action
from app.core.exceptions import UnsafeUrlError
from app.db.enums import LogLevel
from app.orchestration.context import RunContext
from app.orchestration.output import OutputValidationError, validate_output
from app.orchestration.state import AgentState
from app.services.settings.service import host_allowed
from app.websocket.events import EventType

MAX_OUTPUT_ATTEMPTS = 3
#: Finishes refused because the model claimed work that never ran, before the run fails.
MAX_FINISH_REJECTIONS = 2


def _reply(state: AgentState, call: dict[str, Any], text: str) -> list[dict[str, Any]]:
    return [*state["messages"], {"role": "tool", "tool_call_id": call["id"], "content": text}]


async def guard(state: AgentState, rc: RunContext) -> dict[str, Any]:
    pending = list(state["pending_calls"])
    call = pending.pop(0)
    name, args = call["name"], call["arguments"]
    base: dict[str, Any] = {"pending_calls": pending, "current_call": call, "route": "next"}

    if "__invalid_json__" in args:
        return base | {"messages": _reply(state, call, "Error: the tool arguments were not valid JSON. Try again.")}

    if name == "finish_task" and state.get("fabricated"):
        # The model "did" things in text only, and hasn't done a real browser action since.
        rejections = state.get("finish_rejections", 0) + 1
        await rc.log("Finish refused: the model reported actions that never ran", LogLevel.WARNING, "system")
        if rejections > MAX_FINISH_REJECTIONS:
            return base | {
                "finish_rejections": rejections,
                "error": {"code": "unverified_result", "message": "The model kept reporting work it never did (it wrote tool calls as text instead of calling tools)"},
            }
        where = state.get("current_url") or "about:blank"
        text = (
            f"Not finished: the actions you described were written as text and never ran. The browser is on {where}. "
            "Do the steps with real tool calls, then call finish_task with what the tool results show."
        )
        return base | {"finish_rejections": rejections, "messages": _reply(state, call, text)}

    if name == "finish_task":
        task = rc.task_config
        try:
            validated = validate_output(task["outputFormat"], args.get("output"), task.get("outputSchema"))
        except OutputValidationError as exc:
            attempts = state["output_attempts"] + 1
            await rc.log(f"Final output rejected: {exc}", LogLevel.WARNING, "system")
            if attempts >= MAX_OUTPUT_ATTEMPTS:
                return base | {"output_attempts": attempts, "error": {"code": "output_invalid", "message": f"The final output was invalid: {exc}"}}
            return base | {"output_attempts": attempts, "messages": _reply(state, call, f"Error: {exc}. Fix the output and call finish_task again.")}
        final = {"format": validated.format, "content": validated.content, "data": validated.data, "summary": str(args.get("summary") or "")[:2000]}
        return base | {"final": final, "messages": _reply(state, call, "Task finished.")}

    if name == "request_human_help":
        reason = str(args.get("reason") or "The agent asked for help")[:500]
        return base | {"route": "human", "awaiting": {"category": "help", "reason": reason, "call": call}}

    if name not in rc.exposed_tools:
        await rc.emit(EventType.AGENT_ERROR, {"code": "tool_not_permitted", "tool": name})
        await rc.log(f"Blocked call to tool '{name}' (not permitted for this agent)", LogLevel.WARNING, "system")
        return base | {"messages": _reply(state, call, f"Error: the tool '{name}' is not available to you.")}

    if state["browser_actions"] >= rc.limits.max_browser_actions:
        return base | {"error": {"code": "max_browser_actions", "message": f"Reached the maximum of {rc.limits.max_browser_actions} browser actions"}}

    if name == "browser_navigate":
        try:
            url = str(args.get("url", ""))
            # Allowlist first (no DNS needed), then the SSRF check with resolution.
            if url != "about:blank" and not host_allowed(url, rc.allowed_domains):
                raise UnsafeUrlError("this domain is not in the workspace's allowed domains", code="domain_not_allowed")
            args["url"] = await check_navigation(url)
        except UnsafeUrlError as exc:
            await rc.emit(EventType.AGENT_ERROR, {"code": "unsafe_url", "url": str(args.get("url", ""))[:300], "message": exc.message})
            await rc.log(f"Blocked navigation to {str(args.get('url', ''))[:300]}: {exc.message}", LogLevel.WARNING, "system")
            return base | {"messages": _reply(state, call, f"Error: navigation blocked by policy ({exc.message}).")}

    if rc.agent.require_approval_for_sensitive_actions and (need := sensitive_action(name, args)):
        return base | {"route": "human", "awaiting": {"category": need.category, "reason": need.reason, "call": call}}

    return base | {"route": "act"}
