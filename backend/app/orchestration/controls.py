"""Delivery of user control requests (pause/resume/stop/...) to a running worker.

The API writes each request to a durable Redis list and publishes a wake-up on
pub/sub. The worker drains the list at safe points, so requests sent while the
worker was busy (or briefly disconnected) are not lost.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
from typing import Any

from redis.asyncio import Redis

from app.websocket.events import control_channel

logger = logging.getLogger(__name__)


class ExecutionCancelled(Exception):
    def __init__(self, reason: str = "Stopped by user", user_id: str | None = None) -> None:
        super().__init__(reason)
        self.reason = reason
        self.user_id = user_id


class ControlChannel:
    def __init__(self, redis: Redis, execution_id: str) -> None:
        self.redis = redis
        self.channel = control_channel(execution_id)
        self.queue_key = f"{self.channel}:queue"
        self._wake = asyncio.Event()
        self._task: asyncio.Task[None] | None = None
        self._pubsub: Any = None

    async def start(self) -> None:
        self._pubsub = self.redis.pubsub()
        await self._pubsub.subscribe(self.channel)
        self._task = asyncio.create_task(self._listen())

    async def _listen(self) -> None:
        try:
            async for message in self._pubsub.listen():
                if message.get("type") == "message":
                    self._wake.set()
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - the durable queue is still polled
            logger.warning("Control pub/sub listener stopped; falling back to polling", exc_info=True)

    async def drain(self) -> list[dict[str, Any]]:
        """All pending control requests, oldest first."""
        items: list[dict[str, Any]] = []
        while True:
            raw = await self.redis.lpop(self.queue_key)
            if raw is None:
                break
            try:
                items.append(json.loads(raw))
            except json.JSONDecodeError:
                continue
        self._wake.clear()
        return items

    async def wait(self, timeout: float) -> list[dict[str, Any]]:
        """Wait up to `timeout` seconds for new requests (also polls the list)."""
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(self._wake.wait(), timeout=timeout)
        return await self.drain()

    async def close(self) -> None:
        if self._task:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await self._task
        if self._pubsub is not None:
            with contextlib.suppress(Exception):
                await self._pubsub.unsubscribe(self.channel)
                await self._pubsub.aclose()
