"""Notification email jobs (maintenance queue)."""

from __future__ import annotations

import uuid

from app.core.redis import create_redis
from app.db.session import session_scope
from app.services.notifications import service as notifications
from app.workers.celery_app import celery_app
from app.workers.tasks.maintenance import _run


async def _notify(execution_id: str, kind: str) -> int:
    redis = create_redis()
    try:
        async with session_scope() as db:
            return await notifications.notify_execution(db, redis, uuid.UUID(execution_id), kind)
    finally:
        await redis.aclose()


async def _digest() -> int:
    redis = create_redis()
    try:
        async with session_scope() as db:
            return await notifications.send_weekly_digests(db, redis)
    finally:
        await redis.aclose()


# SMTP outages are retried with backoff; the once-only Redis key is claimed just
# before sending, so a retry after a failed send may skip that email (no duplicates).
@celery_app.task(name="tendril.maintenance.notify_execution", ignore_result=True, autoretry_for=(OSError,), retry_backoff=30, max_retries=3)
def notify_execution(execution_id: str, kind: str) -> int:
    return _run(_notify(execution_id, kind))


@celery_app.task(name="tendril.maintenance.weekly_digest", ignore_result=True)
def weekly_digest() -> int:
    return _run(_digest())
