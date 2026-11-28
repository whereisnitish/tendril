"""Notification emails: queued on the right transitions, sent once, to the right people, respecting settings."""

from __future__ import annotations

import uuid

import pytest

from app.core.redis import create_redis
from app.db.enums import ExecutionStatus
from app.db.models import Execution
from app.db.session import get_sessionmaker
from app.services.executions import service as execution_service
from app.services.executions import state_machine as sm
from app.services.mail import DEV_OUTBOX
from app.services.notifications import service as notifications
from tests.helpers import make_agent, make_credential, make_task


@pytest.fixture(autouse=True)
def no_broker(monkeypatch):  # noqa: ANN001, ANN201
    monkeypatch.setattr(execution_service, "enqueue_execution", lambda eid, countdown=None: f"celery-{eid}")


@pytest.fixture(autouse=True)
def outbox():  # noqa: ANN201
    DEV_OUTBOX.clear()
    yield DEV_OUTBOX
    DEV_OUTBOX.clear()


async def new_run(s) -> str:  # noqa: ANN001
    cred = await make_credential(s, name=f"Key {uuid.uuid4().hex[:6]}")
    agent = await make_agent(s, cred["id"], name="Price Bot")
    task = await make_task(s, agent["id"], name="Collect book prices", runImmediately=True)
    return task["lastExecutionId"]


async def move(eid: str, *targets: ExecutionStatus, **fields) -> None:  # noqa: ANN003
    async with get_sessionmaker()() as db:
        execution = await db.get(Execution, uuid.UUID(eid))
        for target in targets:
            assert await sm.transition(db, execution, target, **fields)


async def send(eid: str, kind: str) -> int:
    redis = create_redis()
    try:
        async with get_sessionmaker()() as db:
            return await notifications.notify_execution(db, redis, uuid.UUID(eid), kind)
    finally:
        await redis.aclose()


AWAITING = {"awaiting": {"category": "purchase", "reason": "Clicking 'Place order' for £12.99"}}


async def test_transitions_queue_emails(register, notifications_queued) -> None:
    s = await register("Notify Owner")
    eid = await new_run(s)
    await move(eid, ExecutionStatus.RUNNING)
    assert notifications_queued == []
    await move(eid, ExecutionStatus.WAITING_FOR_APPROVAL, state=AWAITING)
    assert notifications_queued[-1][:2] == (eid, "approval") and notifications_queued[-1][2] > 0  # delayed
    await move(eid, ExecutionStatus.FAILED, error_code="approval_timeout", error_message="Nobody answered")
    assert notifications_queued[-1] == (eid, "failed", None)


async def test_approval_email_goes_to_the_person_who_started_the_run(register, outbox) -> None:
    s = await register("Run Starter")
    eid = await new_run(s)
    await move(eid, ExecutionStatus.RUNNING, ExecutionStatus.WAITING_FOR_APPROVAL, state=AWAITING)

    assert await send(eid, "approval") == 1
    msg = outbox[-1]
    assert msg["To"] == s.email and msg["Subject"] == "Price Bot needs your approval"
    text = msg.get_body(("plain",)).get_content()
    assert "needs your OK to make a purchase" in text and "Place order" in text
    assert "/dashboard/sessions/" in text or "/dashboard/history/" in text
    html = msg.get_body(("html",)).get_content()
    assert "&#x27;Place order&#x27;" in html  # agent text is escaped in HTML

    # Sent once, even if the job runs again.
    assert await send(eid, "approval") == 0 and len(outbox) == 1


async def test_no_approval_email_once_answered(register, outbox) -> None:
    s = await register("Quick Answer")
    eid = await new_run(s)
    await move(eid, ExecutionStatus.RUNNING, ExecutionStatus.WAITING_FOR_APPROVAL, state=AWAITING)
    await move(eid, ExecutionStatus.RUNNING)  # approved while the email was delayed
    assert await send(eid, "approval") == 0 and outbox == []


async def test_failure_email_and_settings(register, outbox) -> None:
    s = await register("Failure Owner")
    eid = await new_run(s)
    await move(eid, ExecutionStatus.RUNNING, ExecutionStatus.FAILED, error_code="provider_auth_failed", error_message="The provider rejected the API key")
    assert await send(eid, "failed") == 1
    assert outbox[-1]["Subject"] == 'Run failed: "Collect book prices"'
    assert "rejected the API key" in outbox[-1].get_body(("plain",)).get_content()

    # Workspace turned failure emails off.
    r = await s.patch("/api/v1/settings", json={"notifications": {"taskFailures": False}})
    assert r.status_code == 200, r.text
    eid2 = await new_run(s)
    await move(eid2, ExecutionStatus.RUNNING, ExecutionStatus.FAILED, error_code="x", error_message="y")
    assert await send(eid2, "failed") == 0 and len(outbox) == 1


async def test_personal_opt_out(register, outbox) -> None:
    s = await register("Quiet Person")
    assert (await s.patch("/api/v1/users/me", json={"emailNotifications": False})).json()["emailNotifications"] is False
    eid = await new_run(s)
    await move(eid, ExecutionStatus.RUNNING, ExecutionStatus.FAILED, error_code="x", error_message="y")
    assert await send(eid, "failed") == 0 and outbox == []


async def test_weekly_digest(register, outbox) -> None:
    s = await register("Digest Owner")
    eid = await new_run(s)
    await move(eid, ExecutionStatus.RUNNING, ExecutionStatus.FAILED, error_code="x", error_message="y")

    redis = create_redis()
    try:
        async with get_sessionmaker()() as db:
            assert await notifications.send_weekly_digests(db, redis) == 0  # off by default
        assert (await s.patch("/api/v1/settings", json={"notifications": {"weeklyDigest": True}})).status_code == 200
        async with get_sessionmaker()() as db:
            assert await notifications.send_weekly_digests(db, redis) == 1
            assert await notifications.send_weekly_digests(db, redis) == 0  # once per week
    finally:
        await redis.aclose()
    text = outbox[-1].get_body(("plain",)).get_content()
    assert outbox[-1]["Subject"].startswith("Your week in")
    assert "1 run: 0 completed, 1 failed." in text and "Price Bot (1)" in text and '"Collect book prices"' in text
