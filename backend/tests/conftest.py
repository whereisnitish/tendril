"""Test harness.

Integration tests run against real PostgreSQL and Redis (see README → Testing).
Connection URLs come from TEST_DATABASE_URL / TEST_REDIS_URL. The test database is
created if missing and migrated with Alembic, so migrations are exercised too.
"""

from __future__ import annotations

import os
import uuid
from collections.abc import AsyncIterator

from cryptography.fernet import Fernet

# Configure settings *before* the app is imported.
os.environ.setdefault("TEST_DATABASE_URL", "postgresql+asyncpg://tendril:tendril@127.0.0.1:55432/tendril_test")
os.environ.setdefault("TEST_REDIS_URL", "redis://127.0.0.1:56379/15")
os.environ["ENVIRONMENT"] = "test"
os.environ["DATABASE_URL"] = os.environ["TEST_DATABASE_URL"]
os.environ["REDIS_URL"] = os.environ["TEST_REDIS_URL"]
os.environ["CELERY_BROKER_URL"] = "memory://"
os.environ["CELERY_RESULT_BACKEND"] = "cache+memory://"
os.environ.setdefault("CREDENTIAL_ENCRYPTION_KEYS", Fernet.generate_key().decode())
os.environ["RATE_LIMIT_ENABLED"] = "false"
os.environ["LOG_JSON"] = "false"
os.environ["ARTIFACTS_DIR"] = os.environ.get("TEST_ARTIFACTS_DIR", os.path.join(os.path.dirname(__file__), ".artifacts"))

import asyncpg  # noqa: E402
import pytest  # noqa: E402
import pytest_asyncio  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.core.redis import create_redis  # noqa: E402
from app.db.session import get_sessionmaker  # noqa: E402
from app.main import create_app  # noqa: E402

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


async def _ensure_database() -> None:
    url = os.environ["TEST_DATABASE_URL"].replace("postgresql+asyncpg://", "postgresql://")
    base, dbname = url.rsplit("/", 1)
    conn = await asyncpg.connect(f"{base}/postgres")
    try:
        exists = await conn.fetchval("SELECT 1 FROM pg_database WHERE datname = $1", dbname)
        if not exists:
            await conn.execute(f'CREATE DATABASE "{dbname}"')
    finally:
        await conn.close()


@pytest_asyncio.fixture(scope="session", autouse=True)
async def _database() -> AsyncIterator[None]:
    await _ensure_database()
    cfg = Config(os.path.join(BACKEND_DIR, "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(BACKEND_DIR, "migrations"))
    import asyncio

    # Alembic's env.py calls asyncio.run(), so run it outside this event loop.
    await asyncio.to_thread(command.downgrade, cfg, "base")
    await asyncio.to_thread(command.upgrade, cfg, "head")
    yield


TABLES_TO_TRUNCATE = [
    "usage_records", "execution_artifacts", "execution_logs", "execution_events", "browser_sessions", "executions",
    "workflow_executions", "workflow_edges", "workflow_nodes", "workflows", "task_inputs", "tasks",
    "agent_tool_permissions", "agents", "llm_credentials", "password_reset_tokens", "refresh_tokens",
    "workspace_invitations", "workspace_members", "workspaces", "user_identities", "user_recovery_codes", "users",
]


@pytest_asyncio.fixture(autouse=True)
async def _clean(_database: None) -> AsyncIterator[None]:
    yield
    async with get_sessionmaker()() as db:
        await db.execute(text(f"TRUNCATE {', '.join(TABLES_TO_TRUNCATE)} RESTART IDENTITY CASCADE"))
        await db.commit()
    redis = create_redis()
    await redis.flushdb()
    await redis.aclose()


@pytest.fixture(autouse=True)
def notifications_queued(monkeypatch):  # noqa: ANN001, ANN201
    """Notification jobs are recorded instead of sent to a broker: [(execution_id, kind, countdown)]."""
    from app.workers import dispatch

    queued: list[tuple[str, str, float | None]] = []
    monkeypatch.setattr(dispatch, "enqueue_notification", lambda eid, kind, countdown=None: queued.append((str(eid), kind, countdown)))
    return queued


@pytest.fixture(autouse=True)
def browser_cleanups_queued(monkeypatch):  # noqa: ANN001, ANN201
    """Kept-browser cleanup jobs are counted instead of sent to a broker; container removal is faked."""
    from app.browser.manager import set_container_remover
    from app.workers import dispatch
    from tests.fake_browser import FakeBrowser

    queued: list[str] = []
    removed: list[str] = []
    monkeypatch.setattr(dispatch, "enqueue_browser_cleanup", lambda: queued.append("cleanup"))

    async def _remove(container_id: str) -> None:
        removed.append(container_id)
        FakeBrowser.containers.pop(container_id, None)

    set_container_remover(_remove)
    yield {"queued": queued, "removed": removed}
    set_container_remover(None)
    FakeBrowser.containers.clear()


@pytest.fixture(autouse=True)
def _no_real_llm():
    """Tests never call real providers: a scripted fake is installed by default."""
    from app.services.llm.client import set_llm_client
    from tests.fakes import FakeLLM

    set_llm_client(FakeLLM())
    yield
    set_llm_client(None)


@pytest_asyncio.fixture
async def app():  # noqa: ANN201
    application = create_app()
    application.state.redis = create_redis()
    yield application
    await application.state.redis.aclose()


@pytest_asyncio.fixture
async def client(app) -> AsyncIterator[AsyncClient]:  # noqa: ANN001
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c


class UserSession:
    """A registered user with helpers for authenticated requests."""

    def __init__(self, client: AsyncClient, data: dict) -> None:
        self.client = client
        self.data = data
        self.user_id = data["user"]["id"]
        self.workspace_id = data["workspaces"][0]["id"]
        self.access = data["tokens"]["accessToken"]
        self.refresh = data["tokens"]["refreshToken"]

    def headers(self, workspace_id: str | None = None) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.access}", "X-Workspace-Id": workspace_id or self.workspace_id}

    async def get(self, url: str, **kw):  # noqa: ANN003, ANN201
        return await self.client.get(url, headers={**self.headers(kw.pop("workspace_id", None)), **kw.pop("headers", {})}, **kw)

    async def post(self, url: str, **kw):  # noqa: ANN003, ANN201
        return await self.client.post(url, headers={**self.headers(kw.pop("workspace_id", None)), **kw.pop("headers", {})}, **kw)

    async def patch(self, url: str, **kw):  # noqa: ANN003, ANN201
        return await self.client.patch(url, headers={**self.headers(kw.pop("workspace_id", None)), **kw.pop("headers", {})}, **kw)

    async def delete(self, url: str, **kw):  # noqa: ANN003, ANN201
        return await self.client.delete(url, headers={**self.headers(kw.pop("workspace_id", None)), **kw.pop("headers", {})}, **kw)


@pytest.fixture
def register(client: AsyncClient):  # noqa: ANN201
    async def _register(name: str = "Alice Example", email: str | None = None, password: str = "Sup3rSecret!pw") -> UserSession:
        email = email or f"{name.split()[0].lower()}-{uuid.uuid4().hex[:6]}@example.com"
        r = await client.post("/api/v1/auth/register", json={"email": email, "password": password, "fullName": name})
        assert r.status_code == 201, r.text
        s = UserSession(client, r.json())
        s.email = email  # type: ignore[attr-defined]
        s.password = password  # type: ignore[attr-defined]
        return s

    return _register
