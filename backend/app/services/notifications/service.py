"""Notification emails: approval needed, run failed, weekly digest.

The workspace chooses which kinds are sent (Settings → Notifications); each person can
turn emails off for themselves (`users.email_notifications`). Run emails go to the person
who started the run (for scheduled runs: whoever created the task), falling back to the
workspace's owners and admins. The digest goes to owners and admins.

Sending happens in the maintenance worker, never in the run itself, and each email is
sent at most once (Redis keys), so retries and duplicate jobs don't spam anyone.
"""

from __future__ import annotations

import hashlib
import html
import json
import logging
import uuid
from dataclasses import dataclass
from datetime import timedelta
from decimal import Decimal

from redis.asyncio import Redis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import now_utc
from app.db.enums import ExecutionStatus, Role
from app.db.models import Agent, BrowserSession, ConversationMessage, Execution, Task, User, Workspace, WorkspaceMember
from app.services.mail import send_email
from app.services.settings.service import effective

logger = logging.getLogger(__name__)

KIND_APPROVAL = "approval"
KIND_FAILED = "failed"
DEDUPE_TTL_SECONDS = 14 * 24 * 3600

# What the agent wants to do, by approval category (see browser/security.py and orchestration/nodes).
_CATEGORY_TEXT = {
    "purchase": "make a purchase",
    "submit": "submit a form",
    "delete": "delete something",
    "message": "send a message",
    "account_settings": "change account settings",
    "verification": "get past a verification check (for example a CAPTCHA)",
}


@dataclass(frozen=True)
class Email:
    subject: str
    text: str
    html: str


def _app_url(path: str) -> str:
    return f"{get_settings().public_app_url.rstrip('/')}{path}"


def _clip(value: str | None, limit: int) -> str:
    value = " ".join((value or "").split())
    return value if len(value) <= limit else value[: limit - 1] + "…"


def render(title: str, paragraphs: list[str], button: tuple[str, str] | None, footer_note: str) -> Email:
    """Plain-text and simple HTML versions of one message. All inputs are plain text (escaped here)."""
    settings_url = _app_url("/dashboard/settings/notifications")
    text_parts = [title, "", *paragraphs]
    if button:
        text_parts += ["", f"{button[0]}: {button[1]}"]
    text_parts += ["", "—", footer_note, f"Email settings: {settings_url}"]

    paras = "".join(f'<p style="margin:0 0 14px;line-height:1.55">{html.escape(p)}</p>' for p in paragraphs)
    btn = ""
    if button:
        btn = (
            f'<p style="margin:22px 0"><a href="{html.escape(button[1], quote=True)}" '
            'style="background:#7c5cff;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;'
            f'font-weight:600;display:inline-block">{html.escape(button[0])}</a></p>'
        )
    body = (
        '<!doctype html><html><body style="margin:0;padding:24px;background:#f4f4f7;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b">'
        '<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px">'
        '<p style="margin:0 0 18px;font-weight:700;color:#7c5cff">🌱 Tendril</p>'
        f'<h1 style="font-size:19px;margin:0 0 14px">{html.escape(title)}</h1>{paras}{btn}'
        '<hr style="border:none;border-top:1px solid #e4e4e7;margin:22px 0 12px">'
        f'<p style="margin:0;font-size:12px;color:#71717a">{html.escape(footer_note)} '
        f'<a href="{html.escape(settings_url, quote=True)}" style="color:#71717a">Email settings</a></p>'
        "</div></body></html>"
    )
    return Email(subject=title, text="\n".join(text_parts) + "\n", html=body)


# ----------------------------------------------------------------- recipients


async def _admins(db: AsyncSession, workspace_id: uuid.UUID) -> list[User]:
    rows = await db.scalars(
        select(User)
        .join(WorkspaceMember, WorkspaceMember.user_id == User.id)
        .where(WorkspaceMember.workspace_id == workspace_id, WorkspaceMember.role.in_((Role.OWNER, Role.ADMIN)))
    )
    return [u for u in rows.all() if u.is_active and u.email_notifications]


async def run_recipients(db: AsyncSession, execution: Execution, task: Task | None) -> list[User]:
    """The person who started the run (if still a member), else the workspace's owners and admins."""
    starter_id = execution.created_by_id or (task.created_by_id if task else None)
    if starter_id is not None:
        member = await db.scalar(
            select(User)
            .join(WorkspaceMember, WorkspaceMember.user_id == User.id)
            .where(User.id == starter_id, WorkspaceMember.workspace_id == execution.workspace_id)
        )
        if member is not None:
            return [member] if member.is_active and member.email_notifications else []
    return await _admins(db, execution.workspace_id)


async def _run_link(db: AsyncSession, execution: Execution, *, live: bool) -> str:
    """Chat if the run came from a chat; the live session view while it's running; else the run details."""
    conversation_id = await db.scalar(select(ConversationMessage.conversation_id).where(ConversationMessage.execution_id == execution.id).limit(1))
    if conversation_id is not None:
        return _app_url(f"/dashboard/chat?c={conversation_id}")
    if live:
        session_id = await db.scalar(select(BrowserSession.id).where(BrowserSession.execution_id == execution.id))
        if session_id is not None:
            return _app_url(f"/dashboard/sessions/{session_id}")
    return _app_url(f"/dashboard/history/{execution.id}")


# ----------------------------------------------------------------- run emails


async def _claim(redis: Redis, key: str) -> bool:
    return bool(await redis.set(key, "1", nx=True, ex=DEDUPE_TTL_SECONDS))


async def notify_execution(db: AsyncSession, redis: Redis, execution_id: uuid.UUID, kind: str) -> int:
    """Send the approval / failure email for a run, if still relevant. Returns how many were sent."""
    execution = await db.get(Execution, execution_id)
    if execution is None:
        return 0
    workspace = await db.get(Workspace, execution.workspace_id)
    if workspace is None:
        return 0
    prefs = effective(workspace.settings).notifications
    task = await db.get(Task, execution.task_id)
    agent = await db.get(Agent, execution.agent_id)
    agent_name = agent.name if agent else "Your agent"
    task_name = _clip(task.name if task else "a task", 120)

    if kind == KIND_APPROVAL:
        if not prefs.approval_requests or execution.status != ExecutionStatus.WAITING_FOR_APPROVAL:
            return 0  # turned off, or already answered while the email was delayed
        awaiting = (execution.state or {}).get("awaiting") or {}
        fingerprint = hashlib.sha256(json.dumps(awaiting, sort_keys=True, default=str).encode()).hexdigest()[:16]
        key = f"notify:{kind}:{execution.id}:{fingerprint}"
        category = str(awaiting.get("category"))
        # The reason is written by the agent and may echo web content: shown as quoted text, never as a link.
        reason = _clip(str(awaiting.get("reason") or ""), 300)
        if category == "help":
            paragraphs = [f'{agent_name} paused "{task_name}" and needs your help.']
        else:
            paragraphs = [f'{agent_name} paused "{task_name}" and needs your OK to {_CATEGORY_TEXT.get(category, "continue")}.']
        if reason:
            paragraphs.append(f'The agent says: "{reason}"')
        paragraphs.append("Nothing happens until you approve, reject, or take control of the browser.")
        email = render(f"{agent_name} needs your approval", paragraphs, ("Review the request", await _run_link(db, execution, live=True)), _footer(workspace))
    elif kind == KIND_FAILED:
        if not prefs.task_failures or execution.status != ExecutionStatus.FAILED:
            return 0
        key = f"notify:{kind}:{execution.id}"
        detail = _clip(execution.error_message or execution.error_code or "No details were recorded.", 500)
        paragraphs = [f'{agent_name} couldn\'t finish "{task_name}".', f"What went wrong: {detail}"]
        email = render(f'Run failed: "{task_name}"', paragraphs, ("See what happened", await _run_link(db, execution, live=False)), _footer(workspace))
    else:
        raise ValueError(f"unknown notification kind: {kind}")

    recipients = await run_recipients(db, execution, task)
    if not recipients or not await _claim(redis, key):
        return 0
    sent = 0
    for user in recipients:
        try:
            await send_email(user.email, email.subject, email.text, email.html)
            sent += 1
        except Exception:  # one bad address or SMTP hiccup shouldn't stop the others
            logger.exception("Notification email failed (kind=%s execution=%s)", kind, execution.id)
    return sent


def _footer(workspace: Workspace) -> str:
    # Workspace names often end in "workspace" already ("Ann's workspace"), so it isn't appended.
    return f"You're getting this because of the notification settings for {workspace.name}."


# ----------------------------------------------------------------- weekly digest


@dataclass
class DigestStats:
    total: int
    completed: int
    failed: int
    tokens: int
    cost_usd: Decimal | None
    top_agents: list[tuple[str, int]]
    recent_failures: list[str]


async def digest_stats(db: AsyncSession, workspace_id: uuid.UUID, since) -> DigestStats:  # noqa: ANN001
    window = (Execution.workspace_id == workspace_id, Execution.created_at >= since)
    counts = dict(
        (await db.execute(select(Execution.status, func.count()).where(*window).group_by(Execution.status))).all()
    )
    tokens, cost = (
        await db.execute(
            select(
                func.coalesce(func.sum(func.coalesce(Execution.input_tokens, 0) + func.coalesce(Execution.output_tokens, 0)), 0),
                func.sum(Execution.cost_usd),
            ).where(*window)
        )
    ).one()
    top = (
        await db.execute(
            select(Agent.name, func.count(Execution.id))
            .join(Agent, Agent.id == Execution.agent_id)
            .where(*window)
            .group_by(Agent.name)
            .order_by(func.count(Execution.id).desc())
            .limit(3)
        )
    ).all()
    failures = (
        await db.scalars(
            select(Task.name)
            .join(Execution, Execution.task_id == Task.id)
            .where(*window, Execution.status == ExecutionStatus.FAILED)
            .order_by(Execution.created_at.desc())
            .limit(5)
        )
    ).all()
    return DigestStats(
        total=sum(counts.values()),
        completed=counts.get(ExecutionStatus.COMPLETED, 0),
        failed=counts.get(ExecutionStatus.FAILED, 0),
        tokens=int(tokens or 0),
        cost_usd=cost,
        top_agents=[(name, n) for name, n in top],
        recent_failures=[_clip(n, 80) for n in failures],
    )


def render_digest(workspace: Workspace, stats: DigestStats) -> Email:
    if stats.total == 0:
        paragraphs = ["No runs this week. Ask an agent something in Chat to get started."]
    else:
        line = f"{stats.total} run{'s' if stats.total != 1 else ''}: {stats.completed} completed, {stats.failed} failed."
        usage = f"Tokens used: {stats.tokens:,}"
        if stats.cost_usd is not None:
            usage += f" (about ${stats.cost_usd:.2f})"
        paragraphs = [line, usage + "."]
        if stats.top_agents:
            paragraphs.append("Busiest agents: " + ", ".join(f"{name} ({n})" for name, n in stats.top_agents) + ".")
        if stats.recent_failures:
            paragraphs.append("Recent failures: " + "; ".join(f'"{n}"' for n in stats.recent_failures) + ".")
    return render(
        f"Your week in {workspace.name}",
        paragraphs,
        ("Open Tendril", _app_url("/dashboard")),
        f"Weekly digest for {workspace.name}. Owners and admins can turn it off.",
    )


async def send_weekly_digests(db: AsyncSession, redis: Redis) -> int:
    """One digest per workspace (that has it on) per ISO week, to its owners and admins."""
    now = now_utc()
    year, week, _ = now.isocalendar()
    since = now - timedelta(days=7)
    sent = 0
    for workspace in (await db.scalars(select(Workspace))).all():
        if not effective(workspace.settings).notifications.weekly_digest:
            continue
        recipients = await _admins(db, workspace.id)
        if not recipients or not await _claim(redis, f"notify:digest:{workspace.id}:{year}-{week}"):
            continue
        email = render_digest(workspace, await digest_stats(db, workspace.id, since))
        for user in recipients:
            try:
                await send_email(user.email, email.subject, email.text, email.html)
                sent += 1
            except Exception:
                logger.exception("Digest email failed (workspace=%s)", workspace.id)
    return sent
