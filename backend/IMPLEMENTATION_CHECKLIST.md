# Implementation checklist

Legend: `[x]` done and verified by tests or a real run · `[~]` partial (see note) · `[ ]` not done

Verification baseline (2026-11-27): `pytest` → **174 passed, 3 skipped** (the 3 are opt-in real-browser /
real-LLM tests). Real browser tests (`tests/test_browser_runtime.py`) → **2 passed inside the worker
container**. Full Compose stack: end-to-end execution, live view through public nginx, and a workflow run
all verified by hand (see notes).

## Phase 0 — Discovery
- [x] Repository and frontend API contract inspected (`src/lib/api`, `src/types`)
- [x] `xtr-dev/mcp-playwright-novnc` read in full and **probed live** (transport, tools, results, noVNC, CLI flags)
- [x] BACKEND_ARCHITECTURE.md, API_CONTRACT.md (endpoint reference generated from OpenAPI)
- [x] Pinned dependencies (`requirements.in` → fully frozen `requirements.txt`; LiteLLM pinned exactly)

## Phase 1 — Foundation
- [x] Settings with production guards, JSON logging with secret redaction, uniform error envelope
- [x] Async SQLAlchemy 2.x, 22 tables, Alembic initial migration (round-trips; seeds provider catalog)
- [x] Redis, rate limiting (fails open with a warning), body size limit, CORS, security headers, request ids
- [x] Auth: register, login, rotating refresh tokens with reuse detection, logout, password reset, change password
- [x] Users, workspaces, members, invitations (accepted on registration), RBAC owner/admin/member
- [x] Health: `/health/live`, `/health/ready` (DB + migration version + Redis)
- [x] Docker Compose stack; nginx re-resolves the API after redeploys
- [x] Tests: auth, RBAC, cross-workspace isolation

## Phase 2 — Agents, tasks, BYOK
- [x] Provider catalog (OpenAI, Anthropic, Gemini, OpenRouter, Ollama), LiteLLM client, error mapping, retries with backoff
- [x] Credentials: Fernet (MultiFernet) encryption, write-only keys, masking, rotation, test connection, Ollama base URL (SSRF-checked)
- [x] Resolver: agent → credential (no global key) → LiteLLM model
- [x] Agents: CRUD, duplicate, pause/resume (also pauses running executions), archive, tool permissions, filters/search/sort/pagination
- [x] Tasks: CRUD, inputs, schedule/unschedule, execute (idempotent), cancel, retry (new record), output, history
- [x] Execution records, validated state machine, task status mirroring

## Phase 3 — Browser runtime
- [x] Hardened browser image `FROM` the reference image pinned by digest; VNC on localhost; separate view-only/control VNC
- [x] `BrowserRuntime` ABC + `PlaywrightMCPRuntime` (MCP SDK streamable HTTP, `/mcp`)
- [x] Docker provisioner: one container per execution, `cap_drop=ALL`, no-new-privileges, mem/CPU/PID limits, no ports, no host mounts, cleanup, orphan reaper
- [x] Persistent per-agent profiles (named volumes) with a lock against concurrent use
- [x] SSRF: Squid egress proxy on an internal network (verified: metadata, private IPs, service names, loopback, DNS-rebinding domain all 403) + app-level checks before navigation and after redirects
- [x] Live view: single-use 60 s tokens, nginx `auth_request` gateway (verified through public nginx: RFB handshake; reuse/tamper/wrong session/wrong mode rejected)
- [x] Filtered Docker API (`docker-socket-proxy`: containers only, no exec)

## Phase 4 — Execution engine
- [x] LangGraph graph: think → guard → act/observe → human → … (prompt-injection fence, compaction)
- [x] Tool calling via LiteLLM; usage records only from provider-reported numbers
- [x] Celery worker queues (`executions`, `workflows`, `maintenance`), beat schedule, atomic claim, heartbeat, stale-execution reaper, redelivery-safe
- [x] Limits: steps, wall clock (task + workspace + platform caps), token budget, browser actions, tool timeouts, loop detection, workspace concurrency (requeue)
- [x] Automatic retry of transient failures with exponential backoff (new execution records)
- [x] Output validation: text / JSON / CSV / structured (JSON Schema) with retries; output artifact
- [x] Downloads collected as artifacts only with the download permission; dangerous file types discarded

## Phase 5 — Real-time and controls
- [x] Events persisted with per-execution `seq`, published on Redis
- [x] WebSockets: first-frame auth, membership check, replay from `lastSeq`, de-duplication, keep-alive, workspace stream (tested against a real server)
- [x] Pause / resume / stop / takeover / release / approve / reject: validated transitions, applied by the worker at safe points
- [x] Human-in-the-loop: sensitive actions and CAPTCHA/verification pages → `waiting_for_approval`

## Phase 6 — Advanced
- [x] Workflows: DAG validation, input/output mappings, conditional routing, delegation via declared edges, stopOnFailure, maxNodeRuns, cancellation, history, idempotent runs (verified on the real stack)
- [x] Artifacts: local storage + MinIO backend, authenticated download, signed short-lived URLs (inline only for safe image/text types)
- [x] Exports: JSON / CSV from execution output
- [x] Analytics: overview, summary with zero-filled daily series, provider/model and agent breakdowns, activity feed
- [x] Workspace settings: limits (capped by platform), security (JS execution switch, domain allowlist enforced at task creation **and on every navigation/redirect**), notification preferences

## Phase 7 — Chat
- [x] Conversations API (`/conversations`, migration `7c1e2a9b4d10`): each message is a real task + execution
      (`trigger=chat`), one run at a time per chat, idempotent sends, private to the user, rollback if queueing fails
- [x] Follow-ups include earlier turns as context inside the untrusted-content fence
- [x] Replies to "request_human_help" reach the agent (the control request's text)
- [x] Final screenshot of the page when a run ends (best effort, permission-aware)
- [x] Frontend `/dashboard/chat`: agent picker, agent + key setup, live steps over WebSocket (replay/resume),
      approve/reject/reply cards, real browser via noVNC (view, takeover → control), pause/resume/stop,
      final screenshot, chat history, phone layout. Verified in a real browser against the full stack with a
      scripted Ollama stand-in (no paid key); tests in `tests/test_conversations.py`

## Known gaps / follow-ups (not claimed as done)
- [~] A chat follow-up runs in a fresh browser (context is carried as text, not the open page).
- [ ] Chat with a real LLM provider wasn't run here (needs your API key); the scripted stand-in exercised the same path.
- [~] Workflows run nodes sequentially; parallel branches are not implemented.
- [~] `monthlyTokenBudget` is stored and validated, but not enforced across executions.
- [~] Notification preferences are stored; no email/webhook delivery for task failures or approvals.
- [~] Mid-run resume after a worker crash is not attempted: the execution is failed (`worker_lost`) and can be retried (browser state can't be restored safely).
- [~] The Docker socket proxy can't inspect request bodies. A compromised worker could still request a privileged container; use a dedicated or rootless Docker host for browsers in production.
- [~] Chromium runs with `--no-sandbox` inside the container (as in the reference image); a seccomp profile to re-enable the sandbox is a follow-up.
- [~] Access tokens are checked when a WebSocket connects. Long-lived connections are not re-authenticated when the token expires.
- [ ] Workspace deletion doesn't yet remove artifact files from storage.
- [x] Frontend accounts: `/login`, `/signup`, `/forgot-password`, `/reset-password` against the real auth API
      (httpOnly refresh cookie, route protection, session refresh, sign-out); verified in a real browser.
- [x] Refresh-token reuse grace window (30 s, only while the session is alive) so concurrent tabs don't
      trigger theft detection (tests: `test_concurrent_refresh_within_grace_window`, `test_grace_window_does_not_survive_logout`).
- [x] nginx overwrites `X-Forwarded-For` (it appended before, and the API trusts the left-most entry, so a
      client could fake its IP and bypass the auth rate limit; verified fixed).
- [~] The auth rate limit is per IP, and auth calls come from the Next.js server, so all users behind one
      Next.js server share a bucket. Run both behind one nginx with `real_ip` or raise the limit in production.
- [x] The Next.js app uses only real data: mock layer, simulator, demo badges and demo mode removed; every
      page reads/writes the API (`src/lib/api/backend.ts`). Pages for features without a backend (billing,
      2FA, IP allowlist, device sessions, fake seat limits) were removed. Verified page by page in a browser.
- [x] Workspace deletion refuses while runs are active (`workspace_busy`) or for a user's only workspace (`last_workspace`).

## Phase 8 — Two-factor authentication, single sign-on, notification emails
- [x] TOTP 2FA: setup with QR code, recovery codes (download/copy, regenerate), sign-in challenge, replay protection,
      attempt limit, disable with password + code, admin reset script (`scripts/disable_mfa.py`); key rotation covers
      2FA secrets. Tests: `tests/test_mfa.py` (including RFC 6238 test vectors).
- [x] SSO: Google, GitHub and generic OIDC; state + PKCE + nonce; JWKS-verified ID tokens; link by verified email;
      optional sign-up; 2FA still required; connected accounts (list, disconnect); SSO-only accounts can set a password.
      Tests: `tests/test_sso.py`.
- [x] Notification emails: approval needed (delayed, skipped if already answered), run failed, weekly digest;
      workspace switches plus a personal opt-out; HTML + text; sent once. Tests: `tests/test_notifications.py`.
- [x] Mailpit profile in Compose for local email testing; `SMTP_SECURITY` (starttls / ssl / none).
- [ ] SAML single sign-on and SCIM provisioning are not implemented.

## Phase 9 — Chat browser kept open between messages
- [x] `--shared-browser-context` in the browser image (verified: a second MCP connection sees the first one's tab).
- [x] Chat runs detach instead of destroying the browser; the next message reattaches (tells the agent the current page);
      idle timeout (10 min), close on page unload/reload (beacon), "Close browser", agent switch, per-workspace cap,
      take control between messages. Tests: `tests/test_kept_browser.py`. Verified end to end in the Compose stack
      (two messages, one container; reload closed it).
- [~] Idle browser time isn't counted in usage (only time inside runs).
- [x] Grounding: replies that write tool calls / tool results as text (seen with Llama 4 Maverick) are detected, the
      invented content is removed, the model is told the real page, and `finish_task` is refused until a real browser
      action happens; repeated attempts fail with `unverified_result`. Tests: `tests/test_grounding.py`.
- [x] "Take control to click and type" button on the live screen (run or kept browser); verified typing into a page.
- [ ] Real-LLM end-to-end test exists (`tests/test_live_llm.py`), but wasn't run here (it needs your API key).
