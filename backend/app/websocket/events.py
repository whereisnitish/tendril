"""Event types and the structured event envelope sent to WebSocket clients.

Envelope::

    {"event": "agent.action_started", "executionId": "...", "seq": 12,
     "timestamp": "2026-11-25T12:00:00Z", "data": {...}}
"""

from __future__ import annotations

from datetime import datetime
from typing import Any


class EventType:
    EXECUTION_QUEUED = "execution.queued"
    EXECUTION_STARTED = "execution.started"
    EXECUTION_PROGRESS = "execution.progress"
    EXECUTION_PAUSED = "execution.paused"
    EXECUTION_RESUMED = "execution.resumed"
    EXECUTION_COMPLETED = "execution.completed"
    EXECUTION_FAILED = "execution.failed"
    EXECUTION_CANCELLED = "execution.cancelled"
    EXECUTION_WAITING_FOR_APPROVAL = "execution.waiting_for_approval"
    EXECUTION_CONTROL_REQUESTED = "execution.control_requested"
    BROWSER_CONNECTED = "browser.connected"
    BROWSER_DISCONNECTED = "browser.disconnected"
    BROWSER_URL_CHANGED = "browser.url_changed"
    BROWSER_TAKEOVER_STARTED = "browser.takeover_started"
    BROWSER_TAKEOVER_ENDED = "browser.takeover_ended"
    AGENT_THINKING = "agent.thinking"
    AGENT_ACTION_STARTED = "agent.action_started"
    AGENT_ACTION_COMPLETED = "agent.action_completed"
    AGENT_ERROR = "agent.error"
    TOOL_CALLED = "tool.called"
    TOOL_RESULT = "tool.result"
    SCREENSHOT_CREATED = "screenshot.created"
    LOG = "log"
    WORKFLOW_STARTED = "workflow.started"
    WORKFLOW_NODE_STARTED = "workflow.node_started"
    WORKFLOW_NODE_COMPLETED = "workflow.node_completed"
    WORKFLOW_COMPLETED = "workflow.completed"
    WORKFLOW_FAILED = "workflow.failed"
    WORKFLOW_CANCELLED = "workflow.cancelled"


#: Events also forwarded to the workspace-wide stream (dashboards).
WORKSPACE_EVENTS = {
    EventType.EXECUTION_QUEUED,
    EventType.EXECUTION_STARTED,
    EventType.EXECUTION_PROGRESS,
    EventType.EXECUTION_PAUSED,
    EventType.EXECUTION_RESUMED,
    EventType.EXECUTION_COMPLETED,
    EventType.EXECUTION_FAILED,
    EventType.EXECUTION_CANCELLED,
    EventType.EXECUTION_WAITING_FOR_APPROVAL,
}


def execution_channel(execution_id: str) -> str:
    return f"exec:{execution_id}:events"


def workspace_channel(workspace_id: str) -> str:
    return f"ws:{workspace_id}:events"


def control_channel(execution_id: str) -> str:
    return f"exec:{execution_id}:control"


def envelope(event: str, execution_id: str, seq: int, timestamp: datetime, data: dict[str, Any]) -> dict[str, Any]:
    return {"event": event, "executionId": execution_id, "seq": seq, "timestamp": timestamp.isoformat().replace("+00:00", "Z"), "data": data}
