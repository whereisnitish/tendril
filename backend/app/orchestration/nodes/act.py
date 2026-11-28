"""act: run one browser tool through the runtime, then observe the result.

Observation covers: storing screenshots/downloads as artifacts, re-validating
the landed URL (redirects), wrapping page content as untrusted, loop detection
and CAPTCHA detection.
"""

from __future__ import annotations

import json
import os
import re
import time
from typing import Any

from app.browser.base import ToolTimeoutError
from app.browser.security import NAVIGATING_TOOLS, check_landed_url, verification_challenge
from app.core.security import now_utc
from app.db.enums import ArtifactKind, LogLevel, ToolPermission
from app.orchestration.context import RunContext
from app.orchestration.prompts import wrap_untrusted
from app.orchestration.state import AgentState
from app.services.settings.service import host_allowed
from app.websocket.events import EventType

_SENSITIVE_KEY = re.compile(r"pass|secret|token|card|cvv|cvc|ssn|pin", re.I)
BLOCKED_DOWNLOAD_EXTENSIONS = {".exe", ".msi", ".dmg", ".pkg", ".bat", ".cmd", ".ps1", ".sh", ".apk", ".app", ".scr", ".jar", ".com", ".vbs", ".dll"}


def redact_args(name: str, args: dict[str, Any]) -> dict[str, Any]:
    """Arguments safe to show in events/logs (typed secrets are masked)."""
    out: dict[str, Any] = {}
    element = str(args.get("element", ""))
    for key, value in args.items():
        if key == "text" and _SENSITIVE_KEY.search(element):
            out[key] = "••••••"
        elif key == "fields" and isinstance(value, list):
            out[key] = [
                {**f, "value": "••••••"} if isinstance(f, dict) and _SENSITIVE_KEY.search(f"{f.get('name', '')} {f.get('type', '')}") else f for f in value
            ]
        elif _SENSITIVE_KEY.search(key):
            out[key] = "••••••"
        else:
            out[key] = value
    return out


def _signature(name: str, args: dict[str, Any]) -> str:
    return name + json.dumps(args, sort_keys=True, default=str)[:500]


async def act(state: AgentState, rc: RunContext) -> dict[str, Any]:
    await rc.checkpoint()
    call = state["current_call"] or {}
    name, args = call["name"], call["arguments"]
    step = state["step"]
    shown_args = redact_args(name, args)

    await rc.emit(EventType.TOOL_CALLED, {"step": step, "tool": name, "arguments": shown_args})
    await rc.emit(EventType.AGENT_ACTION_STARTED, {"step": step, "action": name, "url": args.get("url"), "element": args.get("element")})
    started = time.perf_counter()
    try:
        result = await rc.runtime.execute_tool(name, args, timeout=max(5.0, min(rc.limits.tool_timeout, rc.time_left())))
        ok, error, text = result.ok, result.error, result.text
    except ToolTimeoutError as exc:
        result, ok, error, text = None, False, str(exc), ""
    duration_ms = int((time.perf_counter() - started) * 1000)

    notes: list[str] = []
    artifacts: list[str] = []
    page_url = (result.page_url if result else None) or state["current_url"]
    page_title = result.page_title if result and result.page_title is not None else state["page_title"]

    # Screenshots → artifacts (image bytes are not sent to the model).
    if result and result.images and (rc.capture_screenshots or name == "browser_take_screenshot"):
        for i, (mime, data) in enumerate(result.images):
            ext = "png" if "png" in mime else "jpg"
            artifact = await rc.store_artifact(
                ArtifactKind.SCREENSHOT, f"step-{step:03d}-{i}.{ext}", mime, data, step=step, meta={"url": page_url, "title": page_title}
            )
            artifacts.append(str(artifact.id))
            await rc.emit(EventType.SCREENSHOT_CREATED, {"artifactId": str(artifact.id), "step": step, "url": page_url})
        notes.append(f"[{len(result.images)} screenshot(s) saved as artifacts]")

    # Downloads → artifacts, only with the download permission.
    if result and result.downloads:
        if ToolPermission.DOWNLOAD in rc.allowed_tools:
            for filename, path in result.downloads:
                ext = os.path.splitext(filename)[1].lower()
                if ext in BLOCKED_DOWNLOAD_EXTENSIONS:
                    notes.append(f"[download '{filename}' discarded: file type not allowed]")
                    await rc.log(f"Discarded download with blocked type: {filename}", LogLevel.WARNING, "system")
                    continue
                try:
                    data = await rc.runtime.fetch_file(path, rc.settings.max_artifact_bytes)
                    artifact = await rc.store_artifact(ArtifactKind.DOWNLOAD, filename, "application/octet-stream", data, step=step, meta={"url": page_url})
                    artifacts.append(str(artifact.id))
                    notes.append(f"[downloaded '{filename}' ({len(data)} bytes) saved as an artifact]")
                except Exception as exc:  # noqa: BLE001 - reported to the agent and logs
                    notes.append(f"[download '{filename}' could not be saved: {exc}]")
        else:
            notes.append("[a download was started but this agent is not permitted to download files]")

    # Redirect / navigation policy: re-check where the page actually landed.
    if page_url != state["current_url"] and name in NAVIGATING_TOOLS:
        reason = await check_landed_url(page_url)
        if not reason and page_url and page_url.startswith("http") and not host_allowed(page_url, rc.allowed_domains):
            reason = "the page left the workspace's allowed domains"
        if reason:
            await rc.emit(EventType.AGENT_ERROR, {"code": "unsafe_redirect", "url": (page_url or "")[:300], "message": reason})
            await rc.log(f"Page landed on a disallowed URL ({reason}); leaving it", LogLevel.WARNING, "system")
            try:
                await rc.runtime.execute_tool("browser_navigate", {"url": "about:blank"}, timeout=15)
            except Exception:  # noqa: BLE001
                pass
            notes.append("[the page redirected to a disallowed address and was closed]")
            page_url, page_title, text = "about:blank", "", ""
        else:
            await rc.emit(EventType.BROWSER_URL_CHANGED, {"url": page_url, "title": page_title})
    await rc.update_page(page_url, page_title)

    content = ("" if ok else f"Error: {error}\n") + (wrap_untrusted(text) if text else "") + ("\n" + "\n".join(notes) if notes else "")
    messages = [*state["messages"], {"role": "tool", "tool_call_id": call["id"], "content": content or "Done."}]

    await rc.emit(
        EventType.TOOL_RESULT,
        {"step": step, "tool": name, "ok": ok, "durationMs": duration_ms, "error": error, "pageUrl": page_url, "artifacts": artifacts},
    )
    await rc.emit(EventType.AGENT_ACTION_COMPLETED, {"step": step, "action": name, "ok": ok, "durationMs": duration_ms})
    await rc.log(f"{name} {'ok' if ok else 'failed'} in {duration_ms}ms" + (f": {error}" if error else ""), LogLevel.INFO if ok else LogLevel.WARNING, "browser", {"arguments": shown_args})

    history = [
        *state["tool_history"],
        {"step": step, "tool": name, "arguments": shown_args, "ok": ok, "error": error, "durationMs": duration_ms, "url": page_url, "artifacts": artifacts, "at": now_utc().isoformat()},
    ]
    updates: dict[str, Any] = {
        "messages": messages,
        "current_call": None,
        "current_url": page_url,
        "page_title": page_title,
        "tool_history": history[-200:],
        "browser_actions": state["browser_actions"] + 1,
        "fabricated": False,  # a real action happened since any text-only "calls"
    }

    # Loop detection: the same action over and over is not progress.
    recent = [*state["recent_actions"], _signature(name, args)][-6:]
    updates["recent_actions"] = recent
    if len(recent) >= 5 and len(set(recent[-5:])) == 1:
        updates["error"] = {"code": "loop_detected", "message": f"The agent repeated the same action ({name}) five times"}
    elif len(recent) >= 3 and len(set(recent[-3:])) == 1:
        updates["messages"] = [*messages, {"role": "user", "content": "You have repeated the same action three times. Try a different approach or finish."}]

    if ok and text and verification_challenge(text) and "error" not in updates:
        updates["awaiting"] = {"category": "verification", "reason": "The page shows a CAPTCHA or bot-verification check", "call": None}

    await rc.persist({**state, **updates}, current_action=name)  # type: ignore[typeddict-item]
    await rc.emit(
        EventType.EXECUTION_PROGRESS,
        {"step": step, "maxSteps": rc.limits.max_steps, "browserActions": updates["browser_actions"], "currentUrl": page_url},
    )
    return updates
