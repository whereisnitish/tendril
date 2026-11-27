from __future__ import annotations

import pytest
from sqlalchemy import select

from app.core.encryption import decrypt_secret, mask_secret
from app.db.models import LLMCredential
from app.db.session import get_sessionmaker
from app.services.llm.client import set_llm_client
from tests.fakes import FakeLLM, auth_error, reply
from tests.helpers import make_credential

SECRET = "sk-proj-THIS-IS-A-SECRET-KEY-0000wxyz"


@pytest.fixture
def fake_llm():
    llm = FakeLLM()
    set_llm_client(llm)
    yield llm
    set_llm_client(None)


def test_mask_secret_never_reveals_more_than_four_chars() -> None:
    assert mask_secret("sk-ant-api03-abcdefghijklmnop1234", "sk-ant-") == "sk-ant-…1234"
    assert mask_secret("short") == "••••"


async def test_secret_is_encrypted_at_rest_and_never_returned(register) -> None:
    s = await register("Kay Owner")
    created = await make_credential(s, api_key=SECRET)
    assert created["maskedKey"] == "sk-…wxyz"
    for r in (await s.get("/api/v1/api-keys"), await s.post(f"/api/v1/api-keys/{created['id']}/test")):
        assert SECRET not in r.text and "encrypted" not in r.text.lower()

    async with get_sessionmaker()() as db:
        row = await db.scalar(select(LLMCredential).where(LLMCredential.id == created["id"]))
    assert row.encrypted_secret and SECRET not in row.encrypted_secret
    assert decrypt_secret(row.encrypted_secret) == SECRET


async def test_test_connection_marks_status(register, fake_llm) -> None:
    s = await register("Lee Owner")
    cred = await make_credential(s)
    fake_llm.script = [reply("ok")]
    r = await s.post(f"/api/v1/api-keys/{cred['id']}/test")
    assert r.json()["ok"] is True and r.json()["status"] == "connected"
    # The resolved model carried the decrypted key and LiteLLM's model name.
    call = fake_llm.calls[-1]
    assert call["model"].litellm_model == "openai/gpt-4.1" and call["model"].api_key.startswith("sk-proj-")

    fake_llm.script = [auth_error()]
    r = await s.post(f"/api/v1/api-keys/{cred['id']}/test")
    assert r.json()["ok"] is False and r.json()["status"] == "invalid" and r.json()["errorCode"] == "provider_auth_failed"


async def test_rotation_replaces_secret_and_resets_status(register, fake_llm) -> None:
    s = await register("Rot Owner")
    cred = await make_credential(s, api_key=SECRET)
    r = await s.patch(f"/api/v1/api-keys/{cred['id']}", json={"apiKey": "sk-proj-ROTATED-KEY-zzzzzzzzzzzz9999"})
    assert r.status_code == 200
    body = r.json()
    assert body["maskedKey"] == "sk-…9999" and body["status"] == "untested" and body["rotatedAt"]


async def test_members_cannot_manage_credentials(register) -> None:
    owner = await register("Owner One")
    member = await register("Member One")
    await owner.post("/api/v1/workspaces/current/members", json={"email": member.email, "role": "member"})
    r = await member.post("/api/v1/api-keys", json={"provider": "openai", "name": "x", "apiKey": SECRET}, workspace_id=owner.workspace_id)
    assert r.status_code == 403
    # ...but can list masked metadata (needed to pick a key in the agent builder).
    assert (await member.get("/api/v1/api-keys", workspace_id=owner.workspace_id)).status_code == 200


async def test_credentials_are_workspace_isolated(register) -> None:
    alice = await register("Alice Owner")
    bob = await register("Bob Owner")
    cred = await make_credential(alice)
    assert (await bob.get("/api/v1/api-keys")).json() == []
    assert (await bob.patch(f"/api/v1/api-keys/{cred['id']}", json={"name": "stolen"})).status_code == 404
    assert (await bob.delete(f"/api/v1/api-keys/{cred['id']}")).status_code == 404
    assert (await bob.post(f"/api/v1/api-keys/{cred['id']}/test")).status_code == 404


async def test_ollama_uses_base_url_and_blocks_metadata(register) -> None:
    s = await register("Olly Owner")
    r = await s.post("/api/v1/api-keys", json={"provider": "ollama", "name": "Local", "baseUrl": "https://ollama.example.com"})
    assert r.status_code == 201 and r.json()["maskedKey"] == "https://ollama.example.com"
    for bad in ("http://169.254.169.254", "http://localhost:11434", "http://redis:6379", "http://10.0.0.5:11434"):
        r = await s.post("/api/v1/api-keys", json={"provider": "ollama", "name": f"bad {bad}", "baseUrl": bad})
        assert r.status_code == 422, bad
    # Keyed providers require a key.
    r = await s.post("/api/v1/api-keys", json={"provider": "anthropic", "name": "nokey"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "api_key_required"


async def test_integrations_status(register) -> None:
    s = await register("Int Owner")
    await make_credential(s)
    rows = {i["provider"]["id"]: i for i in (await s.get("/api/v1/integrations")).json()}
    assert rows["openai"]["status"] == "connected" and rows["openai"]["credentialCount"] == 1
    assert rows["anthropic"]["status"] == "not_connected"
    providers = (await s.get("/api/v1/integrations/providers")).json()
    assert {p["id"] for p in providers} == {"openai", "anthropic", "gemini", "openrouter", "ollama"}
