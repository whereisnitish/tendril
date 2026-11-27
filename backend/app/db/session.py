"""Async engine and session factory."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from functools import lru_cache

from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import get_settings


@lru_cache
def get_engine(null_pool: bool = False) -> AsyncEngine:
    settings = get_settings()
    if null_pool:
        # Celery tasks run each job in a fresh event loop; pooled connections
        # are bound to the loop that created them, so workers use NullPool.
        return create_async_engine(settings.database_url, poolclass=NullPool)
    return create_async_engine(
        settings.database_url,
        pool_size=settings.database_pool_size,
        max_overflow=settings.database_pool_size,
        pool_pre_ping=True,
    )


@lru_cache
def get_sessionmaker(null_pool: bool = False) -> async_sessionmaker[AsyncSession]:
    return async_sessionmaker(get_engine(null_pool), expire_on_commit=False, autoflush=False)


async def get_db() -> AsyncIterator[AsyncSession]:
    """FastAPI dependency: one session per request, rolled back on error."""
    async with get_sessionmaker()() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise


@asynccontextmanager
async def session_scope(null_pool: bool = True) -> AsyncIterator[AsyncSession]:
    """Session for background code (workers). Commits are explicit."""
    async with get_sessionmaker(null_pool)() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise
