# API Contract — v1

Base URL: `{origin}/api/v1` · Interactive docs: `/api/v1/docs` · OpenAPI: `/api/v1/openapi.json`

The endpoint reference at the end of this file is **generated from the running app's OpenAPI schema**
(`python scripts/gen_api_contract.py`), so it can't drift from the implementation. This header
describes the conventions every endpoint follows.

## Conventions

| Topic | Rule |
| --- | --- |
| JSON casing | camelCase in requests and responses (`fullName`, `targetUrl`). snake_case is also accepted on input. |
| IDs | UUID strings. |
| Timestamps | ISO-8601 UTC, e.g. `2026-11-25T12:00:00Z`. |
| Enums | Lowercase strings, e.g. `waiting_for_approval`. |
| Versioning | Path-based (`/api/v1`). Breaking changes ship as `/api/v2`; fields are only ever added within v1. |
| Pagination | `?page=1&pageSize=20` (max 100) → `{"items": [...], "total": 42, "page": 1, "pageSize": 20}` |
| Sorting | `?sort=name` or `?sort=-createdAt`-style values listed per endpoint (`-` = descending). |
| Idempotency | `POST /tasks`, `POST /tasks/{id}/execute`, `POST /tasks/{id}/retry`, `POST /workflows/{id}/run` accept `Idempotency-Key: <8–128 chars [A-Za-z0-9_-:.]>`. A repeated key returns the original resource with **200** instead of **201/202**. |
| Request size | Bodies over 1 MiB → `413 payload_too_large`. |
| Rate limits | Per client IP: 240 req/min overall, 10/min on auth endpoints → `429 rate_limited` + `Retry-After`. |
| Request id | Send `X-Request-Id` (optional); every response echoes `X-Request-Id`. |

## Authentication

1. `POST /auth/register` or `POST /auth/login` → `{user, workspaces[], tokens: {accessToken, accessTokenExpiresAt, refreshToken, refreshTokenExpiresAt, tokenType}}`.
2. Send `Authorization: Bearer <accessToken>` (JWT, 15 min).
3. `POST /auth/refresh {refreshToken}` → new pair. Refresh tokens are **single use**: reusing a rotated
   token revokes the whole session family (`401 token_reused`) and the user must sign in again.
4. `POST /auth/logout {refreshToken}` revokes the session family.

## Workspace scoping and roles

- Select the workspace with `X-Workspace-Id: <uuid>` (default: the user's first workspace).
- A workspace the caller doesn't belong to behaves as if it doesn't exist (`404`), as do resources inside it.
- Roles: `owner` > `admin` > `member`.

| Action | member | admin | owner |
| --- | :-: | :-: | :-: |
| View everything in the workspace (credentials: masked metadata only) | ✓ | ✓ | ✓ |
| Agents, tasks, workflows: create/edit/run/control | ✓ | ✓ | ✓ |
| Create/rotate/delete API keys | | ✓ | ✓ |
| Manage members, invitations, workspace settings | | ✓ | ✓ |
| Grant the owner role, delete the workspace | | | ✓ |

## Errors

Every non-2xx response:

```json
{"error": {"code": "invalid_state_transition", "message": "Can't resume an execution that is completed", "details": {"status": "completed", "action": "resume"}}, "requestId": "4f1c…"}
```

| HTTP | Codes (non-exhaustive) |
| --- | --- |
| 400 | `bad_request` |
| 401 | `unauthenticated`, `invalid_token`, `token_expired`, `token_reused`, `invalid_credentials` |
| 403 | `forbidden`, `takeover_required` |
| 404 | `not_found`, `no_output` |
| 409 | `conflict`, `invalid_state_transition`, `task_running`, `agent_paused`, `agent_busy`, `email_taken`, `idempotency_key_reused`, `session_not_live` |
| 413 | `payload_too_large` |
| 422 | `validation_error` (with `details[] = {loc, message, type}`), `unsafe_url`, `credential_missing`, `credential_invalid`, `api_key_required`, `schedule_in_past`, `last_owner` |
| 429 | `rate_limited` |
| 502 | `provider_auth_failed`, `provider_rate_limited`, `provider_model_not_found`, `provider_unreachable`, … (LLM provider errors) |
| 500 | `internal_error` (details never include stack traces) |

## Secrets

API keys are **write-only**. `POST/PATCH /api-keys` accept `apiKey`; every response returns only `maskedKey`
(e.g. `sk-…wxyz`). Keys are Fernet-encrypted at rest and never logged.

## Execution lifecycle

```
queued ──► running ──► completed
  │          │  ▲ ──► failed
  │          ▼  │ ──► cancelled
  │        paused
  │          ▲ │
  │          │ ▼
  │   waiting_for_approval
  └──► cancelled (stop before start)
```

`POST /executions/{id}/control {action}`:

| action | allowed from | effect |
| --- | --- | --- |
| `pause` | running | Agent loop holds before its next step; browser stays open. |
| `resume` | paused (no active takeover) | Continues. |
| `stop` | queued, running, paused, waiting_for_approval | Cancels; in-flight browser action is interrupted; browser torn down. |
| `approve` / `reject` | waiting_for_approval | Performs / skips the pending sensitive action. |
| `takeover` | running, paused, waiting_for_approval | Agent pauses; caller may request a `control` live view. |
| `release` | during a takeover | Returns control to the agent. |

Invalid transitions → `409 invalid_state_transition`. Accepted requests return **202**
`{accepted, action, status, applied}`. `applied: true` only when the API applied it directly (stopping a
queued run); otherwise the worker applies it at its next safe point and emits the matching event
(`execution.paused`, `execution.resumed`, `execution.cancelled`, `browser.takeover_started`, …).
Tasks mirror their latest execution (`task.status`), except `draft` (never run).

## Real-time (WebSocket)

Endpoints: `GET /api/v1/ws/executions/{executionId}` and `GET /api/v1/ws/workspace`.

1. Connect, then send the auth frame within 10 s (tokens are never put in URLs):
   `{"type": "auth", "token": "<accessToken>", "lastSeq": 0}`. For the workspace stream add `"workspaceId"`.
2. The server replays stored events with `seq > lastSeq`, sends `{"type": "ready", "replayed": n, "lastSeq": m}`, then streams live events.
3. Reconnect with the last `seq` you processed. Nothing is lost and nothing is duplicated.
4. Keep-alive: send `{"type":"ping"}` (→ `{"type":"pong"}`). The server pings after 25 s of silence.
5. Close codes: `4401` auth failed, `4404` not found / not a member.

Event envelope:

```json
{"event": "agent.action_started", "executionId": "…", "seq": 12, "timestamp": "2026-11-25T12:00:00Z",
 "data": {"step": 4, "action": "browser_navigate", "url": "https://example.com"}}
```

| Event | `data` |
| --- | --- |
| `execution.queued` | `taskId, trigger, attempt` |
| `execution.started` | `attempt, worker` |
| `execution.progress` | `step, maxSteps, browserActions, currentUrl` |
| `execution.paused` / `execution.resumed` | `reason` / `decision?, by?, afterTakeover?` |
| `execution.waiting_for_approval` | `category (purchase\|submit\|delete\|account_settings\|message\|help\|verification), reason, tool?, arguments?` |
| `execution.control_requested` | `action, by` |
| `execution.completed` | `summary, outputFormat, steps` |
| `execution.failed` / `execution.cancelled` | `code, message` |
| `browser.connected` / `browser.disconnected` | `sessionId, liveView` / `sessionId, reason` |
| `browser.url_changed` | `url, title` |
| `browser.takeover_started` / `browser.takeover_ended` | `userId` / — |
| `agent.thinking` | `step, thought?` |
| `agent.action_started` / `agent.action_completed` | `step, action, url?, element?` / `step, action, ok, durationMs` |
| `agent.error` | `code (tool_not_permitted\|unsafe_url\|unsafe_redirect\|…), message?, tool?, url?` |
| `tool.called` / `tool.result` | `step, tool, arguments (secrets masked)` / `step, tool, ok, durationMs, error, pageUrl, artifacts[]` |
| `screenshot.created` | `artifactId, step, url` |
| `workflow.*` (workspace stream) | `workflowExecutionId, workflowId, nodeKey?, status?` |

The workspace stream carries only `execution.*` lifecycle events and `workflow.*` events.

## Live browser view (noVNC)

1. `POST /browser-sessions/{id}/live-view {"mode": "view" | "control"}` →
   `{"url": "wss://host/live/<sessionId>/<mode>/websockify?token=…", "mode", "expiresAt"}`.
2. Open the URL with an RFB client (e.g. `@novnc/novnc` `RFB`) within 60 s. Tokens are **single use**.
3. `view` connects to a view-only VNC server (input is impossible server-side). `control` requires that
   the caller started a takeover (`POST /executions/{id}/control {"action":"takeover"}`), and connects
   to the interactive VNC server.
4. Headless sessions have no live view (`liveViewAvailable: false`).

## Frontend mapping notes

The Next.js app maps these responses into its own types in `src/lib/api/backend.ts` (for example task
status `waiting_for_approval` -> `waiting_approval`, `inputs` -> `variables`, `toolPermissions` -> `tools`,
`navigationTimeoutMs` -> `timeoutSeconds`, and events/logs/artifacts -> the run timeline). There is no mock layer.
