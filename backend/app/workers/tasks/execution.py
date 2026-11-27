"""Celery entry point for agent executions."""

from __future__ import annotations

import asyncio
import logging
import uuid

from app.db.session import get_engine
from app.orchestration.runner import run_execution
from app.workers.celery_app import celery_app
from app.workers.dispatch import enqueue_execution

logger = logging.getLogger(__name__)


async def _run(execution_id: uuid.UUID, worker_id: str) -> str:
    try:
        return await run_execution(execution_id, worker_id=worker_id, requeue=lambda eid, countdown: enqueue_execution(eid, countdown=countdown))
    finally:
        # Each job runs in a fresh event loop; drop connections bound to it.
        await get_engine(True).dispose()


@celery_app.task(name="agentline.run_execution", bind=True, acks_late=True, ignore_result=True)
def run_execution_task(self, execution_id: str) -> str:  # noqa: ANN001
    worker_id = f"{self.request.hostname}:{self.request.id}"
    try:
        return asyncio.run(_run(uuid.UUID(execution_id), worker_id))
    except Exception:
        # The runner records failures itself; anything reaching here is a bug
        # in the worker plumbing and must be visible.
        logger.exception("run_execution crashed", extra={"execution_id": execution_id})
        raise
