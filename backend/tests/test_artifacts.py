from __future__ import annotations

import hashlib
import uuid
from datetime import timedelta

import jwt
import pytest

from app.core.config import get_settings
from app.core.security import now_utc
from app.db.enums import ArtifactKind, ExecutionStatus
from app.db.models import Execution, ExecutionArtifact
from app.db.session import get_sessionmaker
from app.services.executions import service as execution_service
from app.services.storage import get_storage, make_key
from tests.helpers import make_agent, make_credential, make_task

PNG = b"\x89PNG\r\n\x1a\n" + b"\x01" * 64


@pytest.fixture(autouse=True)
def no_broker(monkeypatch):
    monkeypatch.setattr(execution_service, "enqueue_execution", lambda eid, countdown=None: f"celery-{eid}")


async def make_execution(s, output: dict | None = None) -> str:  # noqa: ANN001
    cred = await make_credential(s, name=f"key-{uuid.uuid4().hex[:8]}")
    agent = await make_agent(s, cred["id"])
    eid = (await make_task(s, agent["id"], runImmediately=True))["lastExecutionId"]
    if output is not None:
        async with get_sessionmaker()() as db:
            e = await db.get(Execution, uuid.UUID(eid))
            e.output = output
            e.status = ExecutionStatus.COMPLETED
            await db.commit()
    return eid


async def add_artifact(s, eid: str, name: str, data: bytes, content_type: str, kind: ArtifactKind = ArtifactKind.SCREENSHOT) -> str:  # noqa: ANN001
    ws = uuid.UUID(s.workspace_id)
    key = make_key(ws, uuid.UUID(eid), name)
    await get_storage().put(key, data, content_type)
    async with get_sessionmaker()() as db:
        a = ExecutionArtifact(
            workspace_id=ws, execution_id=uuid.UUID(eid), kind=kind, name=name, content_type=content_type, size_bytes=len(data),
            sha256=hashlib.sha256(data).hexdigest(), storage_backend="local", storage_key=key, meta={},
        )
        db.add(a)
        await db.commit()
        return str(a.id)


async def test_metadata_and_download(register) -> None:
    s = await register("Art Owner")
    eid = await make_execution(s)
    aid = await add_artifact(s, eid, "step-001.png", PNG, "image/png")
    meta = (await s.get(f"/api/v1/artifacts/{aid}")).json()
    assert meta["name"] == "step-001.png" and meta["sizeBytes"] == len(PNG) and meta["kind"] == "screenshot"
    assert [a["id"] for a in (await s.get(f"/api/v1/executions/{eid}/artifacts")).json()] == [aid]
    r = await s.get(f"/api/v1/artifacts/{aid}/download")
    assert r.status_code == 200 and r.content == PNG
    assert r.headers["content-type"] == "image/png"
    assert r.headers["content-disposition"] == 'attachment; filename="step-001.png"'
    assert r.headers["x-content-type-options"] == "nosniff"


async def test_filename_is_sanitised(register) -> None:
    s = await register("San Owner")
    eid = await make_execution(s)
    aid = await add_artifact(s, eid, '../../etc/"evil"\r\nX-Hdr: 1.csv', b"a,b\n1,2\n", "text/csv", ArtifactKind.DOWNLOAD)
    cd = (await s.get(f"/api/v1/artifacts/{aid}/download")).headers["content-disposition"]
    assert cd.startswith('attachment; filename="') and "\r" not in cd and "\n" not in cd and ".." not in cd and cd.count('"') == 2


async def test_cross_workspace_access_is_404(register) -> None:
    alice = await register("Alice Owner")
    bob = await register("Bob Owner")
    eid = await make_execution(alice, {"format": "json", "content": "{}", "data": {}})
    aid = await add_artifact(alice, eid, "x.png", PNG, "image/png")
    for method, url in [
        ("get", f"/api/v1/artifacts/{aid}"),
        ("get", f"/api/v1/artifacts/{aid}/download"),
        ("post", f"/api/v1/artifacts/{aid}/signed-url"),
        ("get", f"/api/v1/executions/{eid}/export"),
    ]:
        assert (await getattr(bob, method)(url)).status_code == 404, url
    assert (await alice.client.get(f"/api/v1/artifacts/{aid}/download")).status_code == 401  # no auth at all


async def test_signed_url_works_without_auth_and_rejects_bad_tokens(register, client) -> None:
    s = await register("Sig Owner")
    eid = await make_execution(s)
    aid = await add_artifact(s, eid, "shot.png", PNG, "image/png")
    other = await add_artifact(s, eid, "other.png", PNG, "image/png")
    signed = (await s.post(f"/api/v1/artifacts/{aid}/signed-url")).json()
    assert signed["url"].startswith(f"/api/v1/artifacts/content/{aid}?token=") and signed["expiresAt"]

    r = await client.get(signed["url"])  # no Authorization header
    assert r.status_code == 200 and r.content == PNG and r.headers["content-disposition"].startswith("inline")

    token = signed["url"].split("token=")[1]
    assert (await client.get(f"/api/v1/artifacts/content/{other}?token={token}")).status_code == 401  # bound to one artifact
    tampered = token[:-4] + ("AAAA" if not token.endswith("AAAA") else "BBBB")
    assert (await client.get(f"/api/v1/artifacts/content/{aid}?token={tampered}")).status_code == 401
    settings = get_settings()
    expired = jwt.encode(
        {"sub": s.user_id, "type": "artifact", "jti": "x", "aid": aid, "ws": s.workspace_id, "exp": now_utc() - timedelta(seconds=1)},
        settings.jwt_secret, algorithm="HS256",
    )
    r = await client.get(f"/api/v1/artifacts/content/{aid}?token={expired}")
    assert r.status_code == 401 and r.json()["error"]["code"] == "token_expired"
    # An access token is not an artifact token.
    assert (await client.get(f"/api/v1/artifacts/content/{aid}?token={s.access}")).status_code == 401


async def test_signed_url_token_from_other_workspace_cannot_reach_artifact(register, client) -> None:
    alice = await register("Alice Owner")
    bob = await register("Bob Owner")
    a_eid = await make_execution(alice)
    a_aid = await add_artifact(alice, a_eid, "a.png", PNG, "image/png")
    forged = jwt.encode(
        {"sub": bob.user_id, "type": "artifact", "jti": "y", "aid": a_aid, "ws": bob.workspace_id, "exp": now_utc() + timedelta(minutes=1)},
        get_settings().jwt_secret, algorithm="HS256",
    )
    assert (await client.get(f"/api/v1/artifacts/content/{a_aid}?token={forged}")).status_code == 404


async def test_non_image_signed_content_is_attachment(register, client) -> None:
    s = await register("Att Owner")
    eid = await make_execution(s)
    aid = await add_artifact(s, eid, "page.html", b"<script>alert(1)</script>", "text/html", ArtifactKind.DOWNLOAD)
    url = (await s.post(f"/api/v1/artifacts/{aid}/signed-url")).json()["url"]
    r = await client.get(url)
    assert r.headers["content-disposition"].startswith("attachment") and "sandbox" in r.headers["content-security-policy"]


async def test_export_json_and_csv(register) -> None:
    s = await register("Exp Owner")
    rows = [{"name": "A", "price": 9.5}, {"name": "B", "price": 3, "tags": ["x"]}]
    eid = await make_execution(s, {"format": "json", "content": "...", "data": {"items": rows}, "summary": "ok"})
    r = await s.get(f"/api/v1/executions/{eid}/export", params={"format": "json"})
    assert r.status_code == 200 and r.json() == {"items": rows}
    assert r.headers["content-disposition"].startswith('attachment; filename="execution-')
    r = await s.get(f"/api/v1/executions/{eid}/export", params={"format": "csv"})
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    lines = r.text.strip().splitlines()
    assert lines[0] == "name,price,tags" and lines[1] == "A,9.5," and lines[2] == 'B,3,"[""x""]"'


async def test_export_csv_output_and_errors(register) -> None:
    s = await register("Exp2 Owner")
    csv_eid = await make_execution(s, {"format": "csv", "content": "a,b\n1,2\n", "data": [{"a": "1", "b": "2"}]})
    assert (await s.get(f"/api/v1/executions/{csv_eid}/export", params={"format": "csv"})).text == "a,b\n1,2\n"
    text_eid = await make_execution(s, {"format": "text", "content": "Just prose.", "data": None})
    r = await s.get(f"/api/v1/executions/{text_eid}/export", params={"format": "csv"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "not_tabular"
    assert (await s.get(f"/api/v1/executions/{text_eid}/export")).json() == {"output": "Just prose."}
    no_out = await make_execution(s)
    r = await s.get(f"/api/v1/executions/{no_out}/export")
    assert r.status_code == 409 and r.json()["error"]["code"] == "no_output"
    assert (await s.get(f"/api/v1/executions/{text_eid}/export", params={"format": "xml"})).status_code == 422
