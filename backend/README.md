# Tendril backend

FastAPI + Celery + LangGraph backend for a multi-tenant browser automation platform. Users create AI
agents, bring their own LLM keys, and run browser tasks in isolated Playwright MCP + noVNC containers
that they can watch and control live.

- Architecture and security model: [BACKEND_ARCHITECTURE.md](BACKEND_ARCHITECTURE.md)
- REST/WebSocket contract (endpoint reference generated from OpenAPI): [API_CONTRACT.md](API_CONTRACT.md)
- What is done and verified: [IMPLEMENTATION_CHECKLIST.md](IMPLEMENTATION_CHECKLIST.md)

## Run the full stack (Docker Compose)

Requirements: Docker Engine 24+ with Compose v2, Linux containers. About 2 GB RAM per concurrent browser.

```bash
bash setup.sh               # from the repo root (Windows: .\setup.ps1): writes infrastructure/.env, builds, starts
# or by hand:
cd infrastructure
cp .env.example .env
docker compose run --rm --no-deps api python scripts/generate_key.py   # paste the output into .env
docker compose up -d --build   # migrations run automatically (service "migrate")
curl http://localhost:8080/api/v1/health/ready
```

| URL | What |
| --- | --- |
| `http://localhost:3000` | Web app (service `web`) |
| `http://localhost:8080/api/v1` | REST API |
| `http://localhost:8080/api/v1/docs` | OpenAPI UI |
| `ws://localhost:8080/api/v1/ws/...` | Execution / workspace event streams |
| `ws://localhost:8080/live/...` | noVNC live view (authenticated, via `POST /browser-sessions/{id}/live-view`) |

Services: `web` (Next.js), `api`, `worker` (executions + workflows), `maintenance` (periodic jobs), `scheduler` (Celery
beat), `postgres`, `redis`, `nginx`, `live-proxy` (noVNC gateway), `egress-proxy` (Squid; the browsers'
only route to the internet), `docker-proxy` (filtered Docker API), `browser-image` (build-only), and
optional `minio` (`--profile minio`).

Scale workers with `docker compose up -d --scale worker=3`. Each worker process runs
`WORKER_CONCURRENCY` executions; each execution gets its own browser container.

### The web app

The `web` service builds the Next.js app from the repo root. Its browser-facing URLs
(`NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_WS_URL`) are compiled in, so rebuild it after changing them
(`docker compose up -d --build web`). To run the web app outside Docker instead, see
[CONTRIBUTING.md](../CONTRIBUTING.md): set the three URLs in `.env.local`, add its origin to `CORS_ORIGINS`,
and point `PUBLIC_APP_URL` (used in password-reset links) at it.

Sign-in requests come from the web app's server, so the per-IP auth rate limit
(`RATE_LIMIT_AUTH_PER_MINUTE`) sees that server's address. Everything else is called from the user's
browser directly.

## Local development (API outside Docker)

See [CONTRIBUTING.md](../CONTRIBUTING.md#backend-outside-docker-for-api-work). Agent runs need the worker
on the browser network, so run the worker via Compose even in development.

## Database migrations

Alembic is the only schema-management path (`create_all` is never used).

```bash
alembic upgrade head                                   # apply (Compose runs this automatically)
alembic revision --autogenerate -m "describe change"   # new migration; review it before committing
alembic downgrade -1
```

The initial migration also seeds the LLM provider catalog (`llm_providers`).

## Tests

```bash
cd backend
python -m pytest -q          # unit + integration (real Postgres/Redis, fake LLM, fake browser)
```

- Integration tests use `TEST_DATABASE_URL` (default `…127.0.0.1:55432/tendril_test`, created and
  migrated automatically) and `TEST_REDIS_URL` (default DB 15).
- No test calls a paid API: a scripted fake LLM is installed for every test.
- Real browser runtime (Docker + MCP), run inside the worker so it sees the browser network:

  ```bash
  cd infrastructure
  docker compose run --rm -v "$PWD/../backend/tests:/app/tests" -v "$PWD/../backend/pytest.ini:/app/pytest.ini" \
    -e RUN_BROWSER_TESTS=1 -e TEST_DATABASE_URL=postgresql+asyncpg://USER:PASS@postgres:5432/tendril_test \
    -e TEST_REDIS_URL=redis://redis:6379/15 worker pytest -q tests/test_browser_runtime.py
  docker compose exec worker python scripts/browser_smoke.py    # quick isolation/lifecycle check
  ```

- Real LLM + real browser (optional, uses your key): add `-e LIVE_LLM_PROVIDER=openai -e LIVE_LLM_MODEL=gpt-4.1-mini -e LIVE_LLM_API_KEY=…`
  and run `tests/test_live_llm.py`.

## Configuration

All settings are environment variables (see `app/core/config.py` and `infrastructure/.env.example`).
In `ENVIRONMENT=production` the app refuses to start without a strong `JWT_SECRET`,
`CREDENTIAL_ENCRYPTION_KEYS`, and a non-wildcard `CORS_ORIGINS`.

Rotate the credential encryption key by putting a new key **first** in `CREDENTIAL_ENCRYPTION_KEYS`
(keep the old one after it), restarting, then running `python scripts/rotate_credentials.py`.

## Production deployment notes

- Terminate TLS in front of `nginx` (or add certificates to it) and set `LIVE_VIEW_PUBLIC_BASE=wss://your-host/live`.
- Put Postgres and Redis on managed or backed-up volumes. Redis needs persistence (AOF is on) because
  control requests and pub/sub go through it.
- Run browsers on a **dedicated Docker host** (point `DOCKER_HOST` at it) so the API and data never share
  a kernel with untrusted web content. Rootless Docker or gVisor (`runsc`) for browser containers is
  strongly recommended.
- Set resource limits (`BROWSER_MEM_LIMIT`, `BROWSER_CPUS`) and worker concurrency to fit the host.
- Mail: set `MAIL_BACKEND=smtp` and `SMTP_*` (password resets, invitations, notification emails).
  `SMTP_SECURITY` is `starttls` (default), `ssl` or `none` (local test servers only).
- Lost 2FA device and recovery codes: after checking who's asking, run
  `docker compose exec api python scripts/disable_mfa.py person@example.com`.
- Rotating `CREDENTIAL_ENCRYPTION_KEYS` also re-encrypts two-factor secrets (`scripts/rotate_credentials.py`).
- Back up `artifacts` (or use MinIO / S3-compatible storage with `STORAGE_BACKEND=minio`).

## Security summary

- Tenancy: every query is scoped by `workspace_id`. Foreign IDs return 404. RBAC is checked in API dependencies and services.
- Auth: Argon2id passwords, 15-minute JWT access tokens, rotating refresh tokens with reuse detection, single-use reset tokens.
- Two-factor: TOTP (RFC 6238) with the secret Fernet-encrypted, replay protection (a code's time step can't be reused),
  10 single-use hashed recovery codes, and a sign-in challenge that allows 5 attempts and completes once.
- Single sign-on: authorization code flow with `state` (single use, bound to the browser by an httpOnly cookie),
  PKCE and `nonce`; OIDC ID tokens verified against the provider's JWKS, issuer, audience and expiry. Accounts are
  linked only by a verified email.
- BYOK: Fernet-encrypted at rest, write-only, masked in responses, redacted from logs. Key rotation is supported.
- Browsers: one container per execution, no published ports, `cap_drop=ALL`, `no-new-privileges`, memory/CPU/PID limits, no host mounts, internal network, egress through a Squid proxy that refuses private/metadata destinations after DNS resolution, app-level URL checks before every navigation and after every redirect.
- Live view: VNC bound to localhost inside the container. View-only and control VNC are separate servers. Access needs a 60-second single-use token checked by nginx `auth_request`, and control also needs an active takeover.
- Agents: tool permissions are enforced in code (JavaScript, uploads, downloads are opt-in or never exposed); sensitive actions and CAPTCHAs require a human; page content is fenced as untrusted data.
