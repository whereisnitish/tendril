"""Celery application. Imported by the API only to enqueue jobs (no heavy imports here)."""

from __future__ import annotations

from celery import Celery
from celery.schedules import crontab

from app.core.config import get_settings

settings = get_settings()

celery_app = Celery("tendril", broker=settings.broker_url, backend=settings.result_backend, include=["app.workers.tasks"])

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
        "tendril.run_execution": {"queue": "executions"},
        "tendril.run_workflow": {"queue": "workflows"},
        "tendril.maintenance.*": {"queue": "maintenance"},
    },
    beat_schedule={
        "dispatch-scheduled-tasks": {"task": "tendril.maintenance.dispatch_scheduled", "schedule": 30.0},
        "reap-stale-executions": {"task": "tendril.maintenance.reap_stale", "schedule": 60.0},
        "reap-orphan-browsers": {"task": "tendril.maintenance.reap_browsers", "schedule": 120.0},
        "close-idle-chat-browsers": {"task": "tendril.maintenance.close_idle_browsers", "schedule": 30.0},
        "prune-old-events": {"task": "tendril.maintenance.prune_events", "schedule": crontab(hour=3, minute=17)},
        # Mondays 08:00 UTC; workspaces opt in under Settings → Notifications.
        "weekly-digest": {"task": "tendril.maintenance.weekly_digest", "schedule": crontab(day_of_week="mon", hour=8, minute=0)},
    },
)
