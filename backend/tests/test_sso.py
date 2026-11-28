"""Single sign-on: provider config, state handling, account linking, ID token validation.

The provider round trip (`sso.fetch_identity`) is replaced in API tests; ID token
validation is tested directly with a locally generated signing key.
"""

from __future__ import annotations

import time
from urllib.parse import parse_qs, urlparse

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

from app.core import totp
from app.core.config import get_settings
from app.core.exceptions import AuthenticationError
from app.services.auth import sso


@pytest.fixture
def providers_on(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = get_settings()
    for name, value in {
        "github_client_id": "gh-client",
        "github_client_secret": "gh-secret",
        "google_client_id": "google-client",
        "google_client_secret": "google-secret",
    }.items():
        monkeypatch.setattr(settings, name, value)
    monkeypatch.setattr(
        sso,
        "discover",
        _async(
            {
                "issuer": sso.GOOGLE_ISSUER,
                "authorization_endpoint": "https://accounts.example/authorize",
                "token_endpoint": "https://accounts.example/token",
                "jwks_uri": "https://accounts.example/jwks",
            }
        ),
    )


def _async(value):  # noqa: ANN001, ANN202
    async def _f(*_a, **_k):  # noqa: ANN002, ANN003, ANN202
        return value

    return _f


def fake_identity(monkeypatch: pytest.MonkeyPatch, **kw) -> None:  # noqa: ANN003
    identity = sso.ExternalIdentity(
        provider=kw.get("provider", "github"),
        subject=kw.get("subject", "12345"),
        email=kw.get("email", "octo@example.com"),
        email_verified=kw.get("email_verified", True),
        name=kw.get("name", "Octo Cat"),
        avatar_url="https://avatars.example/octo.png",
    )
    monkeypatch.setattr(sso, "fetch_identity", _async(identity))


async def start(client, provider: str = "github") -> str:  # noqa: ANN001
    r = await client.post(f"/api/v1/auth/sso/{provider}/authorize")
    assert r.status_code == 200, r.text
    return r.json()["state"]


async def test_no_providers_unless_configured(client) -> None:
    assert (await client.get("/api/v1/auth/sso/providers")).json() == []
    r = await client.post("/api/v1/auth/sso/github/authorize")
    assert r.status_code == 404 and r.json()["error"]["code"] == "sso_provider_not_found"


async def test_authorize_urls(client, providers_on) -> None:
    assert [p["id"] for p in (await client.get("/api/v1/auth/sso/providers")).json()] == ["google", "github"]

    gh = (await client.post("/api/v1/auth/sso/github/authorize")).json()
    q = parse_qs(urlparse(gh["authorizationUrl"]).query)
    assert gh["authorizationUrl"].startswith("https://github.com/login/oauth/authorize?")
    assert q["client_id"] == ["gh-client"] and q["state"] == [gh["state"]]
    assert q["redirect_uri"] == [f"{get_settings().public_app_url.rstrip('/')}/api/auth/sso/github/callback"]

    g = (await client.post("/api/v1/auth/sso/google/authorize")).json()
    q = parse_qs(urlparse(g["authorizationUrl"]).query)
    assert q["code_challenge_method"] == ["S256"] and q["code_challenge"][0] and q["nonce"][0]
    assert "openid" in q["scope"][0]


async def test_first_sign_in_creates_an_account(client, providers_on, monkeypatch) -> None:
    fake_identity(monkeypatch)
    state = await start(client)
    r = await client.post("/api/v1/auth/sso/github/callback", json={"code": "abc", "state": state})
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["user"]["email"] == "octo@example.com" and data["user"]["hasPassword"] is False
    assert data["workspaces"][0]["role"] == "owner"
    headers = {"Authorization": f"Bearer {data['tokens']['accessToken']}"}
    identities = (await client.get("/api/v1/users/me/identities", headers=headers)).json()
    assert [(i["provider"], i["providerName"]) for i in identities] == [("github", "GitHub")]

    # The state was consumed.
    again = await client.post("/api/v1/auth/sso/github/callback", json={"code": "abc", "state": state})
    assert again.status_code == 401 and again.json()["error"]["code"] == "sso_state_invalid"


async def test_state_is_bound_to_its_provider(client, providers_on, monkeypatch) -> None:
    fake_identity(monkeypatch)
    state = await start(client, "google")
    r = await client.post("/api/v1/auth/sso/github/callback", json={"code": "abc", "state": state})
    assert r.status_code == 401 and r.json()["error"]["code"] == "sso_state_invalid"


async def test_links_to_existing_account_by_verified_email(client, register, providers_on, monkeypatch) -> None:
    s = await register("Linked Person", email="linked@example.com")
    fake_identity(monkeypatch, email="LINKED@example.com", subject="777")
    r = await client.post("/api/v1/auth/sso/github/callback", json={"code": "x", "state": await start(client)})
    assert r.status_code == 200 and r.json()["user"]["id"] == s.user_id
    # Next time the link (provider + subject) is used, even if the email changed upstream.
    fake_identity(monkeypatch, email="new-address@example.com", subject="777")
    r = await client.post("/api/v1/auth/sso/github/callback", json={"code": "x", "state": await start(client)})
    assert r.json()["user"]["id"] == s.user_id


async def test_unverified_email_is_not_trusted(client, register, providers_on, monkeypatch) -> None:
    await register("Victim", email="victim@example.com")
    fake_identity(monkeypatch, email="victim@example.com", email_verified=False)
    r = await client.post("/api/v1/auth/sso/github/callback", json={"code": "x", "state": await start(client)})
    assert r.status_code == 422 and r.json()["error"]["code"] == "sso_email_unverified"


async def test_signup_can_be_turned_off(client, providers_on, monkeypatch) -> None:
    monkeypatch.setattr(get_settings(), "sso_allow_signup", False)
    fake_identity(monkeypatch, email="stranger@example.com")
    r = await client.post("/api/v1/auth/sso/github/callback", json={"code": "x", "state": await start(client)})
    assert r.status_code == 401 and r.json()["error"]["code"] == "sso_signup_disabled"


async def test_sso_still_requires_two_factor(client, register, providers_on, monkeypatch) -> None:
    s = await register("Two Factor Sso", email="tf@example.com")
    secret = (await s.post("/api/v1/users/me/mfa/setup")).json()["secret"]
    assert (await s.post("/api/v1/users/me/mfa/enable", json={"code": totp.code_at(secret, totp.current_step())})).status_code == 200
    fake_identity(monkeypatch, email="tf@example.com")
    r = await client.post("/api/v1/auth/sso/github/callback", json={"code": "x", "state": await start(client)})
    assert r.status_code == 200 and r.json()["mfaRequired"] is True and "tokens" not in r.json()


async def test_sso_only_account_sets_a_password_and_unlinking(client, providers_on, monkeypatch) -> None:
    fake_identity(monkeypatch)
    data = (await client.post("/api/v1/auth/sso/github/callback", json={"code": "x", "state": await start(client)})).json()
    headers = {"Authorization": f"Bearer {data['tokens']['accessToken']}"}
    identity_id = (await client.get("/api/v1/users/me/identities", headers=headers)).json()[0]["id"]

    blocked = await client.delete(f"/api/v1/users/me/identities/{identity_id}", headers=headers)
    assert blocked.status_code == 422 and blocked.json()["error"]["code"] == "last_sign_in_method"

    r = await client.post("/api/v1/users/me/password", headers=headers, json={"newPassword": "Brand-new-pass1"})
    assert r.status_code == 200, r.text
    login = await client.post("/api/v1/auth/login", json={"email": "octo@example.com", "password": "Brand-new-pass1"})
    headers = {"Authorization": f"Bearer {login.json()['tokens']['accessToken']}"}
    assert (await client.delete(f"/api/v1/users/me/identities/{identity_id}", headers=headers)).status_code == 204


async def test_password_account_must_give_current_password(register) -> None:
    s = await register("Has Password")
    r = await s.post("/api/v1/users/me/password", json={"newPassword": "Brand-new-pass1"})
    assert r.status_code == 401 and r.json()["error"]["code"] == "invalid_credentials"


# ----------------------------------------------------------------- ID token validation


class FakeJwks:
    def __init__(self, public_key) -> None:  # noqa: ANN001
        self.public_key = public_key

    def get_signing_key_from_jwt(self, _token: str):  # noqa: ANN202
        return type("K", (), {"key": self.public_key})()


@pytest.fixture
def keys():  # noqa: ANN201
    private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    return private, private.public_key()


PROVIDER = sso.Provider("oidc", "Okta", "oidc", "client-123", "secret", "https://idp.example")
DISCOVERY = {"issuer": "https://idp.example", "jwks_uri": "https://idp.example/keys"}


def make_token(private, **overrides) -> str:  # noqa: ANN001, ANN003
    now = int(time.time())
    claims = {"iss": "https://idp.example", "aud": "client-123", "sub": "u1", "iat": now, "exp": now + 300, "nonce": "n-1", "email": "a@b.c"}
    claims.update(overrides)
    return jwt.encode(claims, private, algorithm="RS256")


def test_valid_id_token(keys) -> None:
    private, public = keys
    claims = sso.validate_id_token(PROVIDER, DISCOVERY, make_token(private), "n-1", FakeJwks(public))
    assert claims["sub"] == "u1"


@pytest.mark.parametrize(
    "overrides", [{"aud": "someone-else"}, {"iss": "https://evil.example"}, {"nonce": "other"}, {"exp": int(time.time()) - 3600}]
)
def test_id_token_rejections(keys, overrides) -> None:  # noqa: ANN001
    private, public = keys
    with pytest.raises(AuthenticationError):
        sso.validate_id_token(PROVIDER, DISCOVERY, make_token(private, **overrides), "n-1", FakeJwks(public))


def test_id_token_signed_by_another_key_is_rejected(keys) -> None:
    _, public = keys
    other = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    with pytest.raises(AuthenticationError):
        sso.validate_id_token(PROVIDER, DISCOVERY, make_token(other), "n-1", FakeJwks(public))
