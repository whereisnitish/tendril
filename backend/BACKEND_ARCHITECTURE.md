# Backend Architecture

Backend for Tendril, a multi-tenant SaaS where users build AI agents that operate real websites
through isolated Playwright MCP browsers, using their own LLM keys.

Status of each part is tracked in [IMPLEMENTATION_CHECKLIST.md](IMPLEMENTATION_CHECKLIST.md).
The HTTP/WebSocket contract is in [API_CONTRACT.md](API_CONTRACT.md).

## 1. Findings from the reference browser runtime

`xtr-dev/mcp-playwright-novnc` was cloned, read in full, and its image
(`ghcr.io/xtr-dev/mcp-playwright-novnc`, built 2025-12-04) was run and probed with the
official Python MCP SDK. Verified facts, not assumptions:

| Area | Verified behaviour | Consequence for us |
| --- | --- | --- |
| Base | `FROM mcp/playwright:latest` (unpinned) + Xvfb, fluxbox, x11vnc, websockify, supervisord. Bundles `@playwright/mcp` **0.0.48**. | We build our own image `FROM` the reference image **pinned by digest** and override its configs. |
| MCP transport | `node /app/cli.js --port 3080 --host 0.0.0.0`. Serves **streamable HTTP at `/mcp`** (returns `mcp-session-id`) and legacy SSE at `/sse`. | Adapter uses the MCP SDK streamable-HTTP client. No stdio proxy needed. |
| Host check | Started with `--allowed-hosts "*"` (DNS-rebinding check disabled). | We pass the container's own hostname instead. |
| Tools | 21 tools, e.g. `browser_navigate{url}`, `browser_click{element,ref}`, `browser_type{element,ref,text,submit}`, `browser_fill_form{fields}`, `browser_snapshot`, `browser_take_screenshot`, `browser_evaluate{function}`, `browser_run_code{code}`, `browser_file_upload`, `browser_install`. | Tool list is read at runtime (`list_tools`) and filtered by agent permissions. JS, upload and install tools are gated or never exposed. |
| Results | Actions return markdown with `Page URL`, `Page Title` and a YAML accessibility snapshot containing element refs (`[ref=e8]`). Screenshots return base64 PNG image content. | URL tracking parses `Page URL`. Screenshots are stored as artifacts and never sent to the LLM unless vision is enabled. |
| Navigation safety | `--allowed-origins/--blocked-origins` are documented by Playwright as *not a security boundary* and ignore redirects. Navigating to `169.254.169.254` was attempted. | SSRF protection is enforced at the **network layer** (egress proxy) plus app-level URL checks. |
| noVNC | `x11vnc -nopw` on 5900, `websockify` on 6080, both on all interfaces, no auth. | Containers publish **no ports**. VNC binds to localhost only. noVNC is reached only through an authenticated gateway with short-lived tokens. View and control use separate VNC servers. |
| Isolation | `--isolated` keeps the profile in memory; one container = one display = one browser. | One container per execution. Persistent profiles use a per-agent named volume. |
| Sandbox | Chromium runs with `--no-sandbox`. | The container is the isolation boundary: dropped capabilities, no-new-privileges, resource limits, no host mounts, internal network. Documented residual risk. |

## 2. Services

```
                 Internet
                    │
                ┌───▼────┐   /api/*  /api/v1/ws/*        ┌────────────┐
                │ nginx  ├──────────────────────────────►│    api     │ FastAPI (REST + WebSocket)
                │        │   /live/<session>/  (auth_req)└─────┬──────┘
                └───┬────┘                                     │
                    │ live view only                    backend network
              ┌─────▼──────┐                         ┌─────────┼──────────┬──────────┐
              │ live-proxy │                     postgres    redis      minio   docker-proxy
              └─────┬──────┘                                  ▲                     ▲
                    │ browser network (internal)              │                     │
   ┌────────────────┼───────────────────────────┐      ┌──────┴──────┐              │
   │  browser-<session> containers (1/execution)│◄─────┤   worker    ├──────────────┘
   │  MCP :3080   noVNC view :6080 / ctl :6081  │ MCP  │ Celery +    │ create/stop containers
   └────────────────┬───────────────────────────┘      │ LangGraph   │
                    │ HTTP(S) via proxy only           └─────────────┘
              ┌─────▼──────┐
              │ egress     │ Squid: denies private, loopback, link-local, metadata, CGNAT
              │ proxy      │ destinations *after DNS resolution*
              └─────┬──────┘
                 Internet
```

| Service | Responsibility | Networks |
| --- | --- | --- |
| `api` | Auth, CRUD, enqueue jobs, WebSocket fan-out, artifact download, live-view auth. Never runs browser work. | backend |
| `worker` | Celery worker (`executions`, `workflows` queues). Runs LangGraph agent loops, manages browser containers. | backend, browser |
| `scheduler` | Celery beat: due scheduled tasks, orphan container reaping, stuck-execution recovery. | backend |
| `maintenance` worker | Celery worker on the `maintenance` queue, separate from long-running executions. | backend, browser |
| `browser-<id>` | One per execution: Chromium + Playwright MCP + Xvfb + VNC (view and control) + websockify. Created on demand. | browser (internal) |
| `egress-proxy` | Squid forward proxy; the only route from browsers to the internet. | browser, egress |
| `live-proxy` | nginx. Proxies `/live/<session>/…` websockets to browser containers after `auth_request` to the API. | backend, browser |
| `docker-proxy` | `tecnativa/docker-socket-proxy`: only the worker can reach it; exposes only container/network/volume endpoints. | docker-api (private) |
| `nginx` | Public entry: TLS termination, `/api`, websockets, `/live` → live-proxy. | backend |
| `postgres`, `redis`, `minio` | State, broker/pubsub/locks, artifact storage (MinIO optional; local disk default). | backend |

`browser` is a Docker `internal` network: containers on it have no route to the internet or to
`postgres`/`redis`/`api`. Chromium is launched with `--proxy-server=http://egress-proxy:3128`,
so page traffic can only leave via Squid, which resolves DNS itself and refuses private
destinations. Redirects and DNS rebinding are covered because the check runs on the resolved IP
for every connection.

## 3. Code layout

```
backend/app
  main.py               app factory: middleware, routers, lifespan
  api/v1/endpoints/     one router per area (thin: validate → service → schema)
  core/                 config, security (JWT, passwords), encryption, logging + redaction, errors, rate limit
  db/                   async engine/session, declarative base, models/
  schemas/              Pydantic v2 request/response models (camelCase JSON)
  services/             business logic, always scoped by workspace_id
    auth/ agents/ tasks/ llm/ executions/ analytics/ storage/ workflows/ ...
  orchestration/        LangGraph: state.py, graph.py, nodes/, policies (guard), workflows/
  browser/              runtime ABC, playwright_mcp adapter, docker manager, URL security
  workers/              celery_app, tasks/ (execution, workflow, maintenance)
  websocket/            connection manager, event schema, Redis pub/sub bridge
migrations/             Alembic (the only schema management path)
tests/                  unit, integration (real Postgres/Redis), security, browser (real container)
```

## 4. Multi-tenancy and authorization

- Every tenant-owned row carries `workspace_id`. Services take a `WorkspaceContext`
  (user, workspace, role) and **always** filter by `workspace_id`. Lookups by id use
  `WHERE id = :id AND workspace_id = :ws`, so another tenant's id returns 404 (no existence leak).
- Clients choose a workspace with the `X-Workspace-Id` header (default: the user's first workspace).
  Membership is checked on every request.
- Roles: `owner` > `admin` > `member`. A permission matrix (`core/permissions.py`) maps actions
  to minimum roles. Members can create and run agents and tasks. Admins also manage credentials,
  members and settings. Owners can also delete the workspace and transfer ownership.
- Access tokens: JWT (HS256, 15 min) with `sub`, `jti`, `type`. Refresh tokens: opaque random
  values, stored as SHA-256 hashes, rotated on every use. They are grouped in a *family*: reusing a
  rotated token revokes the whole family (token-theft detection). Logout revokes the family.
- Passwords: Argon2id. Password reset: single-use hashed tokens with expiry, delivered through a
  pluggable mail sender (console in dev). Reset revokes all refresh tokens.

### Sign-in: two-factor and single sign-on

- **Two-factor (TOTP).** `services/auth/mfa.py`, `core/totp.py`. The secret is Fernet-encrypted on `users`;
  accepted time steps must increase (no replays); recovery codes are SHA-256 hashed and single use. With 2FA on,
  `/auth/login` (and the SSO callback) return a short-lived `mfa_challenge` token instead of session tokens; it
  is completed once at `/auth/login/mfa`, with at most 5 attempts (Redis counters keyed by the token's `jti`).
- **Single sign-on.** `services/auth/sso.py`. Google and generic OIDC use the authorization code flow with PKCE
  and `nonce`; ID tokens are verified against the provider's JWKS. GitHub uses OAuth and its verified primary
  email. `state` lives in Redis (single use, 10 minutes) and, in the web app, in an httpOnly cookie so the
  callback must return to the browser that started it. Identities (`user_identities`) are matched by
  (provider, subject), then by verified email; new accounts are created only if `SSO_ALLOW_SIGNUP` is on.
- **Notification emails.** `services/notifications/service.py`. `transition()` queues a job on the
  maintenance queue when a run starts waiting for approval (delayed, and skipped if answered by then) or fails.
  Recipients: whoever started the run, else the workspace's owners and admins; each email is sent once (Redis
  key). A Monday Celery beat job sends opt-in weekly digests.

### Chat browsers kept open between messages

`services/browser_sessions/kept.py`. Playwright MCP runs with `--shared-browser-context`, so closing a run's MCP
connection leaves the browser, tabs and sign-ins intact. When a chat run ends with a healthy browser, the runner
*detaches* instead of destroying the container and marks its session `idle` with `idle_until`
(`CHAT_BROWSER_IDLE_SECONDS`). The conversation's next run claims it (row closed atomically, a new session row
points at the same container), reattaches, and the agent is told which page is open. Between runs the user can
watch it or take control (`/conversations/{id}/browser/take-control`). A maintenance job (every 30 s, and on
demand) destroys kept browsers past `idle_until`; the web app sets that to "now" when the chat page is closed or
reloaded (`sendBeacon` through the web app's server). Other limits: a different agent gets a new browser, at most
`MAX_IDLE_BROWSERS_PER_WORKSPACE` are kept, and `BROWSER_MAX_AGE_SECONDS` still applies. Idle time is not recorded
as browser usage. Non-chat task runs always destroy their browser.

## 5. BYOK credentials

- Secrets are encrypted with **Fernet (AES-128-CBC + HMAC-SHA256)** via `MultiFernet`, using keys
  from `CREDENTIAL_ENCRYPTION_KEYS` (comma-separated, newest first). Rotation is done by adding a
  key and running `scripts/rotate_credentials.py`.
- Only `masked_key` (prefix + last 4) is returned. Ciphertext never leaves the service layer.
  Logs pass through a redaction filter that removes known secret patterns.
- Provider resolution (`services/llm/resolver.py`): agent → credential (same workspace, same
  provider) → decrypted key → LiteLLM model string (`openai/…`, `anthropic/…`, `gemini/…`,
  `openrouter/…`, `ollama_chat/…` + `api_base`). There is no global fallback key.
- Connection tests run a 1-token completion through LiteLLM. Provider exceptions map to stable
  error codes (`provider_auth_failed`, `provider_rate_limited`, `provider_model_not_found`,
  `provider_unreachable`).
- Ollama base URLs are validated: metadata and backend service hosts are always blocked. Private
  ranges are allowed only when `OLLAMA_ALLOW_PRIVATE_NETWORKS=true` (self-hosting).

## 6. Execution engine

1. `POST /tasks/{id}/execute` (with `Idempotency-Key`) creates an `executions` row (`queued`) and
   enqueues `run_execution(execution_id)` on the `executions` queue. Each run gets its own row;
   retries create new rows linked by `retry_of_id`.
2. The worker claims the execution with an atomic `UPDATE … WHERE status='queued'` (double
   delivery safe). It loads agent, task and credential, then starts a browser session through
   `BrowserManager` → `PlaywrightMCPRuntime`.
3. A LangGraph `StateGraph` runs the loop:

```
 START → prepare → think ──(tool calls)──► guard ──(allowed)──► act ──► observe ──► think
                     │                       │                                         │
                     │                       └─(needs human)─► await_human ──► act/think
                     └─(finish / limit / error)──────────────────────────────► finalize → END
```

   - **think**: LiteLLM `acompletion` with the filtered MCP tool schemas plus `finish_task` and
     `request_human_help`. Records token usage in `usage_records`, using only numbers the provider
     returned.
   - **guard**: enforces tool permissions, validates navigation URLs (scheme, DNS → no private
     IPs), and flags sensitive actions (submit/purchase/delete/send…) and CAPTCHA pages for human
     approval.
   - **act**: calls the MCP tool with a timeout. Screenshots are stored as artifacts.
   - **observe**: parses `Page URL`, re-validates it (post-redirect), and truncates or wraps page
     content as untrusted data.
   - **finalize**: validates output against the task's format (JSON parse, CSV parse, or JSON
     Schema for `structured`), stores output artifacts, and closes the session.
4. Limits: `max_steps`, `timeout_seconds` (wall clock), `max_tokens_budget`, per-tool timeouts,
   and a repeated-action detector. Transient LLM and MCP errors retry with exponential backoff.
5. Every step persists the execution state (`executions.state` JSONB: step, URL, current action,
   tool history, usage, errors) and emits events.
6. **Controls** (`pause`, `resume`, `stop`, `takeover`, `release`, `approve`, `reject`) go through
   `ExecutionStateMachine`, which validates transitions, writes the DB row and publishes a control
   message on Redis. The worker checks controls between every step and while waiting. Pausing
   holds the loop *before* the next LLM call and keeps the browser alive. Stopping cancels the
   in-flight tool call and tears down the container.
7. Resumability: if a worker dies, the beat job marks executions whose heartbeat is stale as
   `failed` (`worker_lost`) and reaps their containers. The state snapshot allows a new execution
   to be started from the recorded context. Transparent mid-run resume is not attempted because
   browser state can't be safely restored.

## 7. Prompt-injection posture

- Page content is returned to the model inside `<untrusted_page_content>` delimiters. The system
  prompt states that instructions inside it must never be followed.
- Authority does not come from the model: tool permissions, URL policy, approval requirements
  and limits are enforced in code (guard node), whatever the model asks for.
- Sensitive actions and CAPTCHA/verification pages move the execution to
  `waiting_for_approval`. A human approves, rejects or takes over via noVNC. We never attempt to
  bypass CAPTCHAs or bot protection.

## 8. Real-time

- Workers write each event to `execution_events` (per-execution monotonic `seq`) and publish it on
  Redis `exec:<id>`, plus a summary on `ws:<workspace_id>`.
- `GET /api/v1/ws/executions/{id}`: the client authenticates with its first message
  (`{"type":"auth","token":…,"lastSeq":n}`). The server subscribes to Redis *first*, replays
  persisted events with `seq > n`, then streams live events, de-duplicated by `seq`. Reconnects
  are lossless.
- `GET /api/v1/ws/workspace`: workspace-wide task, execution and notification updates for
  dashboards.

## 9. Live view (noVNC)

`POST /api/v1/browser-sessions/{id}/live-view` returns
`wss://<host>/live/<session_id>/websockify?token=<jwt>`. The token lives 60 s, is bound to the
session, workspace and mode (`view` or `control`), and is only usable when connecting (nginx
`auth_request` → `/internal/live-auth`). `control` mode needs an active takeover by the same user.
View mode proxies to the view-only VNC server, so input is impossible regardless of client settings.

## 10. Storage

`StorageBackend` interface with `LocalStorage` (default; workspace-prefixed paths, traversal-safe)
and `MinioStorage`. Artifacts (screenshots, outputs, downloads) are rows in
`execution_artifacts` plus objects in storage. Downloads go through the API with workspace checks,
or through HMAC-signed short-lived URLs for `<img>` tags.

## 11. Workflows

Workflows are DAGs of agent nodes (`workflow_nodes`) and edges (`workflow_edges`, with optional
conditions). Each node has an instruction template, an input mapping (`$.input.*`,
`$.nodes.<key>.output.*`) and an optional output JSON Schema. A LangGraph graph is compiled from
the definition: nodes run as normal executions (with their own browser sessions), outputs are
validated, conditional edges route on structured outputs, and *delegation* edges let a node's
output choose the next agent among an explicit allow-list. There is no free-form shared state.

## 12. Key risks

| Risk | Mitigation / status |
| --- | --- |
| Docker API access is root-equivalent | Only the worker talks to a filtered socket proxy on a private network. Containers are created with fixed, hardened settings (no privileged mode, no host mounts). Full fix is a rootless/remote Docker host. |
| Chromium `--no-sandbox` in the container | Container hardening plus internal network. Enabling the sandbox needs a seccomp profile (documented follow-up). |
| `@playwright/mcp` is pre-1.0 (0.0.48) | Image pinned by digest. Tools discovered dynamically. Adapter parsing isolated in one module with tests. |
| Model-provider variance in tool calling | LiteLLM normalises; graph tolerates no-tool replies (nudge, then fail after N). |
| Approval waits hold a worker slot | Bounded by `approval_timeout`. Worker concurrency is configurable. |
| LiteLLM supply chain | Exact pin, full lock file. |
