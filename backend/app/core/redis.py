"""Redis connections.

The API keeps one client for the process (created in the app lifespan).
Workers create a client per job because each Celery job runs its own event loop.
"""

from __future__ import annotations

from redis.asyncio import Redis

from app.core.config import get_settings


def create_redis() -> Redis:
    return Redis.from_url(get_settings().redis_url, decode_responses=True, health_check_interval=30)
