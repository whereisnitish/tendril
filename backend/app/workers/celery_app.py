"""Celery application. Imported by the API only to enqueue jobs (no heavy imports here)."""

from __future__ import annotations

from celery import Celery
from celery.schedules import crontab

from app.core.config import get_settings

settings = get_settings()

celery_app = Celery("agentline", broker=settings.broker_url, backend=settings.result_backend, include=["app.workers.tasks"])

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    # Long-running agent jobs: ack after completion so a crashed worker's job
    # is redelivered, and only prefetch one job per process.
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    worker_prefetch_multiplier=1,
    task_track_started=True,
    result_expires=3600,
    broker_transport_options={"visibility_timeout": 4 * 3600},
    task_routes={
        "agentline.run_execution": {"queue": "executions"},
        "agentline.run_workflow": {"queue": "workflows"},
        "agentline.maintenance.*": {"queue": "maintenance"},
    },
    beat_schedule={
        "dispatch-scheduled-tasks": {"task": "agentline.maintenance.dispatch_scheduled", "schedule": 30.0},
        "reap-stale-executions": {"task": "agentline.maintenance.reap_stale", "schedule": 60.0},
        "reap-orphan-browsers": {"task": "agentline.maintenance.reap_browsers", "schedule": 120.0},
        "prune-old-events": {"task": "agentline.maintenance.prune_events", "schedule": crontab(hour=3, minute=17)},
    },
)
