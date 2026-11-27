"""Fixed-window rate limiting in Redis (shared across API replicas)."""

from __future__ import annotations

import logging
import time

from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.core.config import get_settings
from app.core.exceptions import RateLimitedError

logger = logging.getLogger(__name__)


async def enforce_rate_limit(redis: Redis, key: str, per_minute: int) -> None:
    if not get_settings().rate_limit_enabled:
        return
    window = int(time.time() // 60)
    redis_key = f"rl:{key}:{window}"
    try:
        async with redis.pipeline(transaction=True) as pipe:
            pipe.incr(redis_key)
            pipe.expire(redis_key, 65)
            count, _ = await pipe.execute()
    except RedisError:
        # Fail open: a Redis outage must not take the API down. It is logged.
        logger.warning("Rate limiter unavailable; allowing request")
        return
    if int(count) > per_minute:
        retry_after = 60 - int(time.time() % 60)
        raise RateLimitedError(details={"retryAfter": retry_after})
