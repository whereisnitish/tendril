"""Enqueue background jobs by task name (the API never imports worker code)."""

from __future__ import annotations

import uuid

from app.workers.celery_app import celery_app


def enqueue_execution(execution_id: uuid.UUID, countdown: float | None = None) -> str:
    result = celery_app.send_task("agentline.run_execution", args=[str(execution_id)], queue="executions", countdown=countdown)
    return result.id


def enqueue_workflow(workflow_execution_id: uuid.UUID) -> str:
    result = celery_app.send_task("agentline.run_workflow", args=[str(workflow_execution_id)], queue="workflows")
    return result.id
