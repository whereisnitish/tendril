from __future__ import annotations

from app.core.config import get_settings
from app.core.security import hash_password, verify_password
from app.services.mail import DEV_OUTBOX


async def test_password_hashing_uses_argon2() -> None:
    h = hash_password("Correct-horse-9")
    assert h.startswith("$argon2id$")
    assert verify_password("Correct-horse-9", h)
    assert not verify_password("wrong", h)
    assert not verify_password("anything", None)


async def test_register_creates_owner_workspace(register) -> None:
    s = await register("Alice Example")
    assert s.data["workspaces"][0]["role"] == "owner"
    assert "passwordHash" not in s.data["user"]
    r = await s.get("/api/v1/users/me")
    assert r.status_code == 200 and r.json()["fullName"] == "Alice Example"


async def test_register_rejects_duplicate_email_case_insensitive(client, register) -> None:
    s = await register("Bob Example", email="bob@example.com")
    r = await client.post("/api/v1/auth/register", json={"email": "BOB@example.com", "password": "Sup3rSecret!pw", "fullName": "Bob 2"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "email_taken"
    assert s.user_id


async def test_register_enforces_password_strength(client) -> None:
    r = await client.post("/api/v1/auth/register", json={"email": "c@example.com", "password": "alllowercase", "fullName": "C"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"


async def test_login_success_and_failure(client, register) -> None:
    s = await register("Carol Example")
    ok = await client.post("/api/v1/auth/login", json={"email": s.email, "password": s.password})
    assert ok.status_code == 200 and ok.json()["tokens"]["accessToken"]
    bad = await client.post("/api/v1/auth/login", json={"email": s.email, "password": "Wrong-password-1"})
    assert bad.status_code == 401 and bad.json()["error"]["code"] == "invalid_credentials"
    missing = await client.post("/api/v1/auth/login", json={"email": "nobody@example.com", "password": "Wrong-password-1"})
    assert missing.status_code == 401 and missing.json()["error"]["code"] == "invalid_credentials"


async def test_protected_routes_require_valid_token(client) -> None:
    assert (await client.get("/api/v1/users/me")).status_code == 401
    r = await client.get("/api/v1/users/me", headers={"Authorization": "Bearer not-a-jwt"})
    assert r.status_code == 401 and r.json()["error"]["code"] == "invalid_token"


async def test_refresh_rotation_and_reuse_detection(client, register, monkeypatch) -> None:
    monkeypatch.setattr(get_settings(), "refresh_token_reuse_grace_seconds", 0)
    s = await register("Dan Example")
    first = await client.post("/api/v1/auth/refresh", json={"refreshToken": s.refresh})
    assert first.status_code == 200
    rotated = first.json()["refreshToken"]
    assert rotated != s.refresh

    # Reusing the old token is treated as theft: the whole family is revoked.
    reuse = await client.post("/api/v1/auth/refresh", json={"refreshToken": s.refresh})
    assert reuse.status_code == 401 and reuse.json()["error"]["code"] == "token_reused"
    after = await client.post("/api/v1/auth/refresh", json={"refreshToken": rotated})
    assert after.status_code == 401


async def test_concurrent_refresh_within_grace_window(client, register) -> None:
    """Two tabs refreshing with the same token at once must not log the user out."""
    s = await register("Dana Example")
    first = await client.post("/api/v1/auth/refresh", json={"refreshToken": s.refresh})
    second = await client.post("/api/v1/auth/refresh", json={"refreshToken": s.refresh})
    assert first.status_code == 200 and second.status_code == 200
    # Both resulting tokens stay usable.
    for r in (first, second):
        assert (await client.post("/api/v1/auth/refresh", json={"refreshToken": r.json()["refreshToken"]})).status_code == 200


async def test_grace_window_does_not_survive_logout(client, register) -> None:
    s = await register("Dora Example")
    rotated = (await client.post("/api/v1/auth/refresh", json={"refreshToken": s.refresh})).json()
    r = await client.post(
        "/api/v1/auth/logout", json={"refreshToken": rotated["refreshToken"]}, headers={"Authorization": f"Bearer {rotated['accessToken']}"}
    )
    assert r.status_code == 200
    # The old token is within the grace window, but the session was logged out.
    reuse = await client.post("/api/v1/auth/refresh", json={"refreshToken": s.refresh})
    assert reuse.status_code == 401 and reuse.json()["error"]["code"] == "token_reused"


async def test_logout_revokes_refresh_token(client, register) -> None:
    s = await register("Erin Example")
    r = await s.post("/api/v1/auth/logout", json={"refreshToken": s.refresh})
    assert r.status_code == 200
    assert (await client.post("/api/v1/auth/refresh", json={"refreshToken": s.refresh})).status_code == 401


async def test_password_reset_flow(client, register) -> None:
    s = await register("Fay Example")
    DEV_OUTBOX.clear()
    r = await client.post("/api/v1/auth/password-reset/request", json={"email": s.email})
    assert r.status_code == 202
    # Unknown emails get the same response (no account enumeration).
    assert (await client.post("/api/v1/auth/password-reset/request", json={"email": "ghost@example.com"})).status_code == 202
    assert len(DEV_OUTBOX) == 1
    token = DEV_OUTBOX[0].get_content().split("token=")[1].split()[0]

    r = await client.post("/api/v1/auth/password-reset/confirm", json={"token": token, "newPassword": "Brand-new-pass-7"})
    assert r.status_code == 200
    # Single use, and old sessions are revoked.
    again = await client.post("/api/v1/auth/password-reset/confirm", json={"token": token, "newPassword": "Another-pass-77"})
    assert again.status_code == 422
    assert (await client.post("/api/v1/auth/refresh", json={"refreshToken": s.refresh})).status_code == 401
    ok = await client.post("/api/v1/auth/login", json={"email": s.email, "password": "Brand-new-pass-7"})
    assert ok.status_code == 200


async def test_profile_update_and_change_password(client, register) -> None:
    s = await register("Gus Example")
    r = await s.patch("/api/v1/users/me", json={"fullName": "Gus Renamed"})
    assert r.json()["fullName"] == "Gus Renamed"
    r = await s.post("/api/v1/users/me/password", json={"currentPassword": "nope", "newPassword": "Fresh-pass-123"})
    assert r.status_code == 401
    r = await s.post("/api/v1/users/me/password", json={"currentPassword": s.password, "newPassword": "Fresh-pass-123"})
    assert r.status_code == 200


async def test_error_envelope_and_request_id(client) -> None:
    r = await client.get("/api/v1/does-not-exist", headers={"X-Request-Id": "abc123"})
    assert r.status_code == 404
    body = r.json()
    assert body["error"]["code"] == "not_found" and body["requestId"] == "abc123"
    assert r.headers["x-request-id"] == "abc123"
    assert r.headers["x-content-type-options"] == "nosniff"


async def test_request_size_limit(client) -> None:
    r = await client.post("/api/v1/auth/login", content=b"x" * 2_000_000, headers={"Content-Type": "application/json"})
    assert r.status_code == 413
