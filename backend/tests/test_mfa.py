"""Two-factor authentication: TOTP correctness, setup, sign-in challenge, recovery codes, disabling."""

from __future__ import annotations

import base64

import pytest

from app.core import totp

# RFC 6238 appendix B (SHA-1): the ASCII secret "12345678901234567890", 8-digit codes.
RFC_SECRET = base64.b32encode(b"12345678901234567890").decode()


@pytest.mark.parametrize(
    ("unix_time", "expected"),
    [(59, "94287082"), (1111111109, "07081804"), (1111111111, "14050471"), (1234567890, "89005924"), (2000000000, "69279037")],
)
def test_totp_matches_rfc_6238_vectors(unix_time: int, expected: str) -> None:
    assert totp.code_at(RFC_SECRET, unix_time // 30, digits=8) == expected


def test_match_step_allows_one_step_of_drift_only() -> None:
    secret = totp.generate_secret()
    now = 1_700_000_000.0
    step = totp.current_step(now)
    assert totp.match_step(secret, totp.code_at(secret, step), now=now) == step
    assert totp.match_step(secret, totp.code_at(secret, step - 1), now=now) == step - 1
    assert totp.match_step(secret, totp.code_at(secret, step + 1), now=now) == step + 1
    assert totp.match_step(secret, totp.code_at(secret, step - 3), now=now) is None
    assert totp.match_step(secret, "12345", now=now) is None
    assert totp.match_step(secret, "abcdef", now=now) is None


def test_provisioning_uri() -> None:
    uri = totp.provisioning_uri("JBSWY3DPEHPK3PXP", "ann@example.com", "Tendril")
    assert uri.startswith("otpauth://totp/Tendril:ann@example.com?")
    assert "secret=JBSWY3DPEHPK3PXP" in uri and "issuer=Tendril" in uri


class Clock:
    """Moves TOTP time forward so each sign-in can use a fresh code."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.now = 1_800_000_000.0
        monkeypatch.setattr(totp.time, "time", lambda: self.now)

    def tick(self) -> None:
        self.now += 30


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> Clock:
    return Clock(monkeypatch)


async def enable_mfa(s, clock: Clock) -> tuple[str, list[str]]:  # noqa: ANN001
    setup = await s.post("/api/v1/users/me/mfa/setup")
    assert setup.status_code == 200, setup.text
    secret = setup.json()["secret"]
    assert setup.json()["otpauthUri"].startswith("otpauth://totp/")
    r = await s.post("/api/v1/users/me/mfa/enable", json={"code": totp.code_at(secret, totp.current_step())})
    assert r.status_code == 200, r.text
    clock.tick()
    return secret, r.json()["recoveryCodes"]


def code(secret: str) -> str:
    return totp.code_at(secret, totp.current_step())


async def test_setup_requires_a_valid_code(register, clock) -> None:
    s = await register("Mfa Setup")
    await s.post("/api/v1/users/me/mfa/setup")
    bad = await s.post("/api/v1/users/me/mfa/enable", json={"code": "000000"})
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "invalid_mfa_code"
    me = (await s.get("/api/v1/users/me")).json()
    assert me["mfaEnabled"] is False and me["hasPassword"] is True


async def test_enable_then_sign_in_needs_a_code(client, register, clock) -> None:
    s = await register("Mfa User")
    secret, recovery = await enable_mfa(s, clock)
    assert len(recovery) == 10 and len(set(recovery)) == 10
    assert (await s.get("/api/v1/users/me")).json()["mfaEnabled"] is True
    status = (await s.get("/api/v1/users/me/mfa")).json()
    assert status["enabled"] and status["recoveryCodesRemaining"] == 10

    first = await client.post("/api/v1/auth/login", json={"email": s.email, "password": s.password})
    assert first.status_code == 200
    body = first.json()
    assert body["mfaRequired"] is True and "tokens" not in body
    # The challenge token is not a session.
    assert (await client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {body['mfaToken']}"})).status_code == 401

    wrong = await client.post("/api/v1/auth/login/mfa", json={"mfaToken": body["mfaToken"], "code": "000000"})
    assert wrong.status_code == 401 and wrong.json()["error"]["code"] == "invalid_mfa_code"
    ok = await client.post("/api/v1/auth/login/mfa", json={"mfaToken": body["mfaToken"], "code": code(secret)})
    assert ok.status_code == 200 and ok.json()["tokens"]["accessToken"]

    # A completed challenge can't be reused.
    again = await client.post("/api/v1/auth/login/mfa", json={"mfaToken": body["mfaToken"], "code": code(secret)})
    assert again.status_code == 401


async def test_a_code_cannot_be_replayed(client, register, clock) -> None:
    s = await register("Mfa Replay")
    secret, _ = await enable_mfa(s, clock)
    used = code(secret)
    for expected in (200, 401):
        challenge = (await client.post("/api/v1/auth/login", json={"email": s.email, "password": s.password})).json()["mfaToken"]
        r = await client.post("/api/v1/auth/login/mfa", json={"mfaToken": challenge, "code": used})
        assert r.status_code == expected, r.text


async def test_recovery_codes_are_single_use(client, register, clock) -> None:
    s = await register("Mfa Recovery")
    _, recovery = await enable_mfa(s, clock)
    for expected in (200, 401):
        challenge = (await client.post("/api/v1/auth/login", json={"email": s.email, "password": s.password})).json()["mfaToken"]
        # Case and the dash don't matter.
        r = await client.post("/api/v1/auth/login/mfa", json={"mfaToken": challenge, "code": recovery[0].upper().replace("-", "")})
        assert r.status_code == expected, r.text
    assert (await s.get("/api/v1/users/me/mfa")).json()["recoveryCodesRemaining"] == 9


async def test_too_many_wrong_codes_locks_the_challenge(client, register, clock) -> None:
    s = await register("Mfa Brute")
    secret, _ = await enable_mfa(s, clock)
    challenge = (await client.post("/api/v1/auth/login", json={"email": s.email, "password": s.password})).json()["mfaToken"]
    for _ in range(5):
        assert (await client.post("/api/v1/auth/login/mfa", json={"mfaToken": challenge, "code": "111111"})).status_code == 401
    r = await client.post("/api/v1/auth/login/mfa", json={"mfaToken": challenge, "code": code(secret)})
    assert r.status_code == 429 and r.json()["error"]["code"] == "mfa_too_many_attempts"


async def test_regenerating_recovery_codes_invalidates_old_ones(client, register, clock) -> None:
    s = await register("Mfa Regen")
    secret, old = await enable_mfa(s, clock)
    r = await s.post("/api/v1/users/me/mfa/recovery-codes", json={"code": code(secret)})
    assert r.status_code == 200
    new = r.json()["recoveryCodes"]
    assert not set(new) & set(old)
    challenge = (await client.post("/api/v1/auth/login", json={"email": s.email, "password": s.password})).json()["mfaToken"]
    assert (await client.post("/api/v1/auth/login/mfa", json={"mfaToken": challenge, "code": old[0]})).status_code == 401
    assert (await client.post("/api/v1/auth/login/mfa", json={"mfaToken": challenge, "code": new[0]})).status_code == 200


async def test_disable_needs_password_and_code(client, register, clock) -> None:
    s = await register("Mfa Disable")
    secret, _ = await enable_mfa(s, clock)
    bad_pw = await s.post("/api/v1/users/me/mfa/disable", json={"password": "Wrong-password-1", "code": code(secret)})
    assert bad_pw.status_code == 401 and bad_pw.json()["error"]["code"] == "invalid_credentials"
    bad_code = await s.post("/api/v1/users/me/mfa/disable", json={"password": s.password, "code": "000000"})
    assert bad_code.status_code == 401
    ok = await s.post("/api/v1/users/me/mfa/disable", json={"password": s.password, "code": code(secret)})
    assert ok.status_code == 200
    login = await client.post("/api/v1/auth/login", json={"email": s.email, "password": s.password})
    assert login.json()["tokens"]["accessToken"]


async def test_setup_twice_is_rejected_once_enabled(register, clock) -> None:
    s = await register("Mfa Twice")
    await enable_mfa(s, clock)
    r = await s.post("/api/v1/users/me/mfa/setup")
    assert r.status_code == 409 and r.json()["error"]["code"] == "mfa_already_enabled"
