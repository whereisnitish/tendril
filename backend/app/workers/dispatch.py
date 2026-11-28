"""Enqueue background jobs by task name (the API never imports worker code)."""

from __future__ import annotations

import uuid

from app.workers.celery_app import celery_app


def enqueue_execution(execution_id: uuid.UUID, countdown: float | None = None) -> str:
    result = celery_app.send_task("tendril.run_execution", args=[str(execution_id)], queue="executions", countdown=countdown)
    return result.id


def enqueue_workflow(workflow_execution_id: uuid.UUID) -> str:
    result = celery_app.send_task("tendril.run_workflow", args=[str(workflow_execution_id)], queue="workflows")
    return result.id


def enqueue_notification(execution_id: uuid.UUID, kind: str, countdown: float | None = None) -> None:
    """Approval / failure email for a run (sent by the maintenance worker)."""
    celery_app.send_task("tendril.maintenance.notify_execution", args=[str(execution_id), kind], queue="maintenance", countdown=countdown)


def enqueue_browser_cleanup() -> None:
    """Close kept chat browsers that were released or timed out (runs right away)."""
    celery_app.send_task("tendril.maintenance.close_idle_browsers", queue="maintenance")
