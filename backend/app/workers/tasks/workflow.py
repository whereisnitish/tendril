"""Celery entry point for multi-agent workflow runs."""

from __future__ import annotations

import asyncio
import logging
import uuid

from app.db.session import get_engine
from app.orchestration.workflows.runner import run_workflow_execution
from app.workers.celery_app import celery_app

logger = logging.getLogger(__name__)


async def _run(run_id: uuid.UUID) -> str:
    try:
        return await run_workflow_execution(run_id)
    finally:
        await get_engine(True).dispose()


@celery_app.task(name="agentline.run_workflow", bind=True, acks_late=True, ignore_result=True)
def run_workflow_task(self, workflow_execution_id: str) -> str:  # noqa: ANN001
    try:
        return asyncio.run(_run(uuid.UUID(workflow_execution_id)))
    except Exception:
        logger.exception("run_workflow crashed", extra={"workflow_execution_id": workflow_execution_id})
        raise
