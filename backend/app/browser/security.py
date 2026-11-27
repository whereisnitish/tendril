"""Tool permission mapping, navigation checks and human-approval heuristics.

These rules are enforced in code by the orchestrator's guard node. The model
never gets to decide what it is allowed to do.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from app.core.config import get_settings
from app.core.exceptions import UnsafeUrlError
from app.core.net_safety import resolve_and_check
from app.db.enums import ToolPermission

#: MCP tool → permission required. Tools not listed here are never exposed.
TOOL_PERMISSIONS: dict[str, ToolPermission | None] = {
    "browser_navigate": ToolPermission.NAVIGATE,
    "browser_navigate_back": ToolPermission.NAVIGATE,
    "browser_tabs": ToolPermission.NAVIGATE,
    "browser_click": ToolPermission.CLICK,
    "browser_hover": ToolPermission.CLICK,
    "browser_drag": ToolPermission.CLICK,
    "browser_handle_dialog": ToolPermission.CLICK,
    "browser_type": ToolPermission.TYPE,
    "browser_press_key": ToolPermission.TYPE,
    "browser_fill_form": ToolPermission.FILL_FORM,
    "browser_select_option": ToolPermission.FILL_FORM,
    "browser_take_screenshot": ToolPermission.SCREENSHOT,
    "browser_snapshot": ToolPermission.EXTRACT,
    "browser_console_messages": ToolPermission.READ_BROWSER_INFO,
    "browser_network_requests": ToolPermission.READ_BROWSER_INFO,
    "browser_evaluate": ToolPermission.EXECUTE_JS,
    "browser_run_code": ToolPermission.EXECUTE_JS,
    "browser_wait_for": None,  # harmless, always available
}

#: Never exposed regardless of permissions: lifecycle and host-filesystem access
#: are managed by the platform.
NEVER_EXPOSED = {"browser_close", "browser_install", "browser_file_upload", "browser_resize", "browser_pdf_save"}

#: Tools whose result may change the page URL (re-validated afterwards).
NAVIGATING_TOOLS = {"browser_navigate", "browser_navigate_back", "browser_click", "browser_press_key", "browser_type", "browser_fill_form", "browser_tabs", "browser_select_option", "browser_handle_dialog"}


def tool_allowed(tool: str, allowed: set[ToolPermission]) -> bool:
    if tool in NEVER_EXPOSED or tool not in TOOL_PERMISSIONS:
        return False
    required = TOOL_PERMISSIONS[tool]
    return required is None or required in allowed


async def check_navigation(url: str) -> str:
    """Validate a URL the agent wants to open (DNS-resolved, no private targets)."""
    if url in ("about:blank",):
        return url
    return await resolve_and_check(url)


async def check_landed_url(url: str | None) -> str | None:
    """Re-validate the page URL after an action (catches redirects). Returns a reason if unsafe."""
    if not url or url.startswith(("about:", "chrome-error://", "data:")):
        return None
    try:
        await resolve_and_check(url)
    except UnsafeUrlError as exc:
        return exc.message
    return None


@dataclass(frozen=True, slots=True)
class ApprovalNeed:
    reason: str
    category: str


SENSITIVE_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("purchase", re.compile(r"\b(buy|purchase|checkout|place (?:your )?order|pay(?: now)?|complete (?:order|purchase)|subscribe|add payment)\b", re.I)),
    ("submit", re.compile(r"\b(submit|send|post|publish|confirm|register|sign up|apply)\b", re.I)),
    ("delete", re.compile(r"\b(delete|remove|cancel (?:subscription|account|order)|close account|deactivate|unsubscribe)\b", re.I)),
    ("account_settings", re.compile(r"\b(change (?:password|email)|update (?:password|email|billing)|save settings|transfer)\b", re.I)),
    ("message", re.compile(r"\b(send message|reply|post comment|tweet|share)\b", re.I)),
]

VERIFICATION_PATTERNS = re.compile(
    r"(captcha|recaptcha|hcaptcha|turnstile|verify (?:you are|you're) (?:a )?human|are you a robot|checking your browser|cf-challenge|press and hold|unusual traffic|access denied)",
    re.I,
)


def sensitive_action(tool: str, arguments: dict[str, Any]) -> ApprovalNeed | None:
    """Heuristic: does this action submit, buy, delete, send or change account settings?"""
    if tool == "browser_fill_form":
        return None  # filling is reversible; submitting is caught on the click/press
    if tool == "browser_type" and arguments.get("submit"):
        text = f"{arguments.get('element', '')} submit"
    elif tool == "browser_press_key" and str(arguments.get("key", "")).lower() == "enter":
        text = "submit"
    elif tool in ("browser_click", "browser_handle_dialog"):
        text = str(arguments.get("element", "")) + (" confirm" if tool == "browser_handle_dialog" and arguments.get("accept") else "")
    else:
        return None
    for category, pattern in SENSITIVE_PATTERNS:
        if pattern.search(text):
            if category == "submit" and tool == "browser_press_key":
                return None  # pressing Enter in a search box is routine
            return ApprovalNeed(reason=f"The agent wants to perform a sensitive action ({category}): {text.strip()[:200]}", category=category)
    return None


def verification_challenge(page_text: str) -> bool:
    """Is the page a CAPTCHA / bot check? (We never try to bypass these.)"""
    return bool(VERIFICATION_PATTERNS.search(page_text[:20_000]))


def max_tool_timeout() -> float:
    return float(get_settings().tool_call_timeout_seconds)
