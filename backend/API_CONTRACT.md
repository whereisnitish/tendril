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

## Endpoint reference (generated)

Auth: 🔒 = `Authorization: Bearer`, 🏢 = workspace-scoped (`X-Workspace-Id`). Error responses use the envelope above.

### agents

| Method | Path | Auth | Request | Success | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/agents` | 🔒 🏢 | —<br>query: search, status, provider, includeArchived, sort, page, pageSize | 200 `Page_AgentOut_` | List Agents |
| POST | `/api/v1/agents` | 🔒 🏢 | `AgentCreate` | 201 `AgentOut` | Create Agent |
| GET | `/api/v1/agents/{agent_id}` | 🔒 🏢 | — | 200 `AgentOut` | Get Agent |
| PATCH | `/api/v1/agents/{agent_id}` | 🔒 🏢 | `AgentUpdate` | 200 `AgentOut` | Update Agent |
| DELETE | `/api/v1/agents/{agent_id}` | 🔒 🏢 | — | 204  | Archives the agent (history is preserved). Fails while executions are active. |
| POST | `/api/v1/agents/{agent_id}/duplicate` | 🔒 🏢 | — | 201 `AgentOut` | Duplicate Agent |
| POST | `/api/v1/agents/{agent_id}/pause` | 🔒 🏢 | — | 200 `AgentOut` | Stops new executions from starting and asks running ones to pause at their next safe point. |
| POST | `/api/v1/agents/{agent_id}/resume` | 🔒 🏢 | — | 200 `AgentOut` | Allows new executions and resumes executions that were paused because the agent was paused. |

### analytics

| Method | Path | Auth | Request | Success | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/analytics/overview` | 🔒 🏢 | — | 200 `OverviewOut` | Overview |
| GET | `/api/v1/analytics/summary` | 🔒 🏢 | —<br>query: range, from, to | 200 `SummaryOut` | Totals, a zero-filled daily series (UTC days), provider/model usage and per-agent performance. |
| GET | `/api/v1/analytics/activity` | 🔒 🏢 | —<br>query: limit | 200 `ActivityItem[]` | Recent execution lifecycle events in the workspace, newest first. |

### api_keys

| Method | Path | Auth | Request | Success | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/api-keys` | 🔒 🏢 | —<br>query: provider | 200 `CredentialOut[]` | List Keys |
| POST | `/api/v1/api-keys` | 🔒 🏢 | `CredentialCreate` | 201 `CredentialOut` | Create Key |
| PATCH | `/api/v1/api-keys/{credential_id}` | 🔒 🏢 | `CredentialUpdate` | 200 `CredentialOut` | Update Key |
| DELETE | `/api/v1/api-keys/{credential_id}` | 🔒 🏢 | — | 204  | Delete Key |
| POST | `/api/v1/api-keys/{credential_id}/test` | 🔒 🏢 | —<br>query: model | 200 `CredentialTestResult` | Test Key |

### artifacts

| Method | Path | Auth | Request | Success | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/executions/{execution_id}/export` | 🔒 🏢 | —<br>query: format | 200  | Download the execution's final output as JSON or CSV. |
| GET | `/api/v1/artifacts/content/{artifact_id}` | public | —<br>query: token | 200  | Signed-URL access (no Authorization header; for <img> tags). Images and plain text render inline. |
| GET | `/api/v1/artifacts/{artifact_id}` | 🔒 🏢 | — | 200 `ArtifactOut` | Get Artifact |
| GET | `/api/v1/artifacts/{artifact_id}/download` | 🔒 🏢 | — | 200  | Download Artifact |
| POST | `/api/v1/artifacts/{artifact_id}/signed-url` | 🔒 🏢 | — | 200 `SignedUrlOut` | Signed Url |

### auth

| Method | Path | Auth | Request | Success | Description |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/v1/auth/register` | public | `RegisterRequest` | 201 `AuthResponse` | Register |
| POST | `/api/v1/auth/login` | public | `LoginRequest` | 200 `AuthResponse` \| `MfaChallenge` | Password sign-in. Accounts with 2FA get an `mfaToken` to complete at `/auth/login/mfa`. |
| POST | `/api/v1/auth/login/mfa` | public | `MfaLoginRequest` | 200 `AuthResponse` | Second sign-in step: an authenticator code or a recovery code. |
| GET | `/api/v1/auth/sso/providers` | public | — | 200 `SsoProviderOut[]` | Single sign-on methods enabled on this server (empty when none are configured). |
| POST | `/api/v1/auth/sso/{provider}/authorize` | public | — | 200 `SsoAuthorizeOut` | Start single sign-on. The caller redirects the browser to `authorizationUrl` and keeps `state`. |
| POST | `/api/v1/auth/sso/{provider}/callback` | public | `SsoCallbackRequest` | 200 `AuthResponse` \| `MfaChallenge` | Finish single sign-on with the `code` and `state` the provider sent back. |
| POST | `/api/v1/auth/refresh` | public | `RefreshRequest` | 200 `TokenPair` | Refresh |
| POST | `/api/v1/auth/logout` | 🔒 | `LogoutRequest` | 200 `Message` | Logout |
| POST | `/api/v1/auth/password-reset/request` | public | `PasswordResetRequest` | 202 `Message` | Password Reset Request |
| POST | `/api/v1/auth/password-reset/confirm` | public | `PasswordResetConfirm` | 200 `Message` | Password Reset Confirm |

### browser_sessions

| Method | Path | Auth | Request | Success | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/browser-sessions` | 🔒 🏢 | —<br>query: status, live, page, pageSize | 200 `Page_BrowserSessionOut_` | List Sessions |
| GET | `/api/v1/browser-sessions/{session_id}` | 🔒 🏢 | — | 200 `BrowserSessionOut` | Get Session |
| POST | `/api/v1/browser-sessions/{session_id}/live-view` | 🔒 🏢 | `LiveViewRequest` | 200 `LiveViewOut` | Short-lived, single-use noVNC WebSocket URL. `control` requires an active takeover by you. |

### conversations

| Method | Path | Auth | Request | Success | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/conversations` | 🔒 🏢 | —<br>query: page, pageSize | 200 `Page_ConversationOut_` | The current user's chats in this workspace, most recent first. |
| POST | `/api/v1/conversations` | 🔒 🏢 | `ConversationCreate` | 201 `ConversationOut` | Create Conversation |
| GET | `/api/v1/conversations/{conversation_id}` | 🔒 🏢 | — | 200 `ConversationDetail` | Get Conversation |
| PATCH | `/api/v1/conversations/{conversation_id}` | 🔒 🏢 | `ConversationUpdate` | 200 `ConversationOut` | Update Conversation |
| DELETE | `/api/v1/conversations/{conversation_id}` | 🔒 🏢 | — | 204  | Delete Conversation |
| POST | `/api/v1/conversations/{conversation_id}/messages` | 🔒 🏢 | `MessageCreate`<br>headers: Idempotency-Key | 202 `TurnOut` | Send a message to the conversation's agent. The agent's run is queued; follow it on |
| POST | `/api/v1/conversations/{conversation_id}/browser/take-control` | 🔒 🏢 | — | 200 `KeptBrowserOut` | Control the chat's kept browser between messages (e.g. to sign in). Then open a |
| POST | `/api/v1/conversations/{conversation_id}/browser/hand-back` | 🔒 🏢 | — | 200 `KeptBrowserOut` | Hand Back |
| POST | `/api/v1/conversations/{conversation_id}/browser/keep-alive` | 🔒 🏢 | — | 200 `KeptBrowserOut` | Push back the idle deadline while the user is actively using the browser. |
| POST | `/api/v1/conversations/{conversation_id}/browser/close` | 🔒 🏢 | — | 202  | Close the chat's kept browser now (also sent when the chat page is closed or reloaded). |

### executions

| Method | Path | Auth | Request | Success | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/executions` | 🔒 🏢 | —<br>query: status, agentId, taskId, search, createdFrom, createdTo, page, pageSize | 200 `Page_ExecutionOut_` | List Executions |
| GET | `/api/v1/executions/{execution_id}` | 🔒 🏢 | — | 200 `ExecutionDetail` | Get Execution |
| GET | `/api/v1/executions/{execution_id}/events` | 🔒 🏢 | —<br>query: afterSeq, limit | 200 `ExecutionEventOut[]` | Persisted event stream (also used to catch up after a WebSocket reconnect). |
| GET | `/api/v1/executions/{execution_id}/logs` | 🔒 🏢 | —<br>query: afterId, limit | 200 `ExecutionLogOut[]` | List Logs |
| GET | `/api/v1/executions/{execution_id}/artifacts` | 🔒 🏢 | — | 200 `ArtifactOut[]` | List Artifacts |
| POST | `/api/v1/executions/{execution_id}/control` | 🔒 🏢 | `ControlRequest` | 202 `ControlAccepted` | pause · resume · stop · approve · reject · takeover · release. |

### health

| Method | Path | Auth | Request | Success | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/health/live` | public | — | 200 `object` | Process is up (no dependency checks). |
| GET | `/api/v1/health/ready` | public | — | 200  | Dependencies reachable: PostgreSQL (with migrations applied) and Redis. |

### integrations

| Method | Path | Auth | Request | Success | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/integrations/providers` | 🔒 | — | 200 `ProviderOut[]` | Supported LLM providers and their models. |
| GET | `/api/v1/integrations` | 🔒 🏢 | — | 200 `IntegrationOut[]` | Connection status of each provider for the current workspace. |

### settings

| Method | Path | Auth | Request | Success | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/settings` | 🔒 🏢 | — | 200 `WorkspaceSettingsOut` | Effective settings for the current workspace (defaults merged, limits capped by the platform). |
| PATCH | `/api/v1/settings` | 🔒 🏢 | `WorkspaceSettingsPatch` | 200 `WorkspaceSettingsOut` | Deep-merge update. Admins and owners only. |

### tasks

| Method | Path | Auth | Request | Success | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/tasks` | 🔒 🏢 | —<br>query: search, status, agentId, priority, createdFrom, createdTo, sort, page, pageSize | 200 `Page_TaskOut_` | List Tasks |
| POST | `/api/v1/tasks` | 🔒 🏢 | `TaskCreate`<br>headers: Idempotency-Key | 201 `TaskOut` | Create a task. With `runImmediately`, an execution is queued too. |
| GET | `/api/v1/tasks/{task_id}` | 🔒 🏢 | — | 200 `TaskOut` | Get Task |
| PATCH | `/api/v1/tasks/{task_id}` | 🔒 🏢 | `TaskUpdate` | 200 `TaskOut` | Update Task |
| DELETE | `/api/v1/tasks/{task_id}` | 🔒 🏢 | — | 204  | Delete Task |
| POST | `/api/v1/tasks/{task_id}/execute` | 🔒 🏢 | —<br>headers: Idempotency-Key | 202 `ExecutionOut` | Queue a new execution. Repeating a request with the same `Idempotency-Key` |
| POST | `/api/v1/tasks/{task_id}/cancel` | 🔒 🏢 | — | 202 `TaskOut` | Cancel Task |
| POST | `/api/v1/tasks/{task_id}/retry` | 🔒 🏢 | —<br>headers: Idempotency-Key | 202 `ExecutionOut` | Create a new execution linked to the failed one (history is never overwritten). |
| POST | `/api/v1/tasks/{task_id}/schedule` | 🔒 🏢 | `ScheduleRequest` | 200 `TaskOut` | Schedule Task |
| DELETE | `/api/v1/tasks/{task_id}/schedule` | 🔒 🏢 | — | 200 `TaskOut` | Unschedule Task |
| GET | `/api/v1/tasks/{task_id}/output` | 🔒 🏢 | — | 200 `TaskOutput` | Task Output |
| GET | `/api/v1/tasks/{task_id}/executions` | 🔒 🏢 | —<br>query: page, pageSize | 200 `Page_ExecutionOut_` | Task Executions |

### users

| Method | Path | Auth | Request | Success | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/users/me` | 🔒 | — | 200 `UserOut` | Me |
| PATCH | `/api/v1/users/me` | 🔒 | `ProfileUpdate` | 200 `UserOut` | Update Me |
| POST | `/api/v1/users/me/password` | 🔒 | `ChangePasswordRequest` | 200 `Message` | Change Password |
| GET | `/api/v1/users/me/mfa` | 🔒 | — | 200 `MfaStatusOut` | Mfa Status |
| POST | `/api/v1/users/me/mfa/setup` | 🔒 | — | 200 `MfaSetupOut` | New secret and otpauth:// URI (show it as a QR code). Confirm with `/me/mfa/enable` within 10 minutes. |
| POST | `/api/v1/users/me/mfa/enable` | 🔒 | `MfaCodeRequest` | 200 `RecoveryCodesOut` | Turn on 2FA with a code from the app. The recovery codes appear only in this response. |
| POST | `/api/v1/users/me/mfa/recovery-codes` | 🔒 | `MfaCodeRequest` | 200 `RecoveryCodesOut` | Replace all recovery codes (the old ones stop working). |
| POST | `/api/v1/users/me/mfa/disable` | 🔒 | `MfaDisableRequest` | 200 `Message` | Mfa Disable |
| GET | `/api/v1/users/me/identities` | 🔒 | — | 200 `IdentityOut[]` | Identities |
| DELETE | `/api/v1/users/me/identities/{identity_id}` | 🔒 | — | 204  | Unlink Identity |

### workflows

| Method | Path | Auth | Request | Success | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/workflows` | 🔒 🏢 | —<br>query: search, includeArchived, page, pageSize | 200 `Page_WorkflowOut_` | List Workflows |
| POST | `/api/v1/workflows` | 🔒 🏢 | `WorkflowCreate` | 201 `WorkflowOut` | Create Workflow |
| GET | `/api/v1/workflows/runs/{run_id}` | 🔒 🏢 | — | 200 `WorkflowExecutionOut` | Get Run |
| POST | `/api/v1/workflows/runs/{run_id}/cancel` | 🔒 🏢 | — | 202 `WorkflowExecutionOut` | Cancel Run |
| GET | `/api/v1/workflows/{workflow_id}` | 🔒 🏢 | — | 200 `WorkflowOut` | Get Workflow |
| PATCH | `/api/v1/workflows/{workflow_id}` | 🔒 🏢 | `WorkflowUpdate` | 200 `WorkflowOut` | Nodes and edges are replaced together. Refused while a run is active. |
| DELETE | `/api/v1/workflows/{workflow_id}` | 🔒 🏢 | — | 204  | Archives the workflow; past runs remain in history. |
| POST | `/api/v1/workflows/{workflow_id}/duplicate` | 🔒 🏢 | — | 201 `WorkflowOut` | Duplicate Workflow |
| POST | `/api/v1/workflows/{workflow_id}/run` | 🔒 🏢 | `WorkflowRunRequest`<br>headers: Idempotency-Key | 202 `WorkflowExecutionOut` | Queue a run. Repeating the request with the same `Idempotency-Key` returns the original run. |
| GET | `/api/v1/workflows/{workflow_id}/runs` | 🔒 🏢 | —<br>query: page, pageSize | 200 `Page_WorkflowExecutionOut_` | List Runs |

### workspaces

| Method | Path | Auth | Request | Success | Description |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/v1/workspaces` | 🔒 | — | 200 `WorkspaceOut[]` | List Workspaces |
| POST | `/api/v1/workspaces` | 🔒 | `WorkspaceCreate` | 201 `WorkspaceOut` | Create Workspace |
| PATCH | `/api/v1/workspaces/{workspace_id}` | 🔒 | `WorkspaceUpdate` | 200 `WorkspaceOut` | Update Workspace |
| DELETE | `/api/v1/workspaces/{workspace_id}` | 🔒 | — | 204  | Delete Workspace |
| GET | `/api/v1/workspaces/current/members` | 🔒 🏢 | — | 200 `MemberOut[]` | List Members |
| POST | `/api/v1/workspaces/current/members` | 🔒 🏢 | `InviteRequest` | 201 `InviteResult` | Invite Member |
| PATCH | `/api/v1/workspaces/current/members/{member_id}` | 🔒 🏢 | `RoleUpdate` | 200 `MemberOut` | Update Member |
| DELETE | `/api/v1/workspaces/current/members/{member_id}` | 🔒 🏢 | — | 204  | Remove Member |
| GET | `/api/v1/workspaces/current/invitations` | 🔒 🏢 | — | 200 `InvitationOut[]` | List Invitations |
| DELETE | `/api/v1/workspaces/current/invitations/{invitation_id}` | 🔒 🏢 | — | 204  | Revoke Invitation |

## Schemas (generated)

#### ActivityItem

| Field | Type | Required |
| --- | --- | :-: |
| `event` | string | ✓ |
| `executionId` | string | ✓ |
| `taskId` | string | ✓ |
| `taskName` | string | ✓ |
| `agentId` | string | ✓ |
| `agentName` | string | ✓ |
| `timestamp` | string | ✓ |
| `data` | object | ✓ |

#### AgentCreate

| Field | Type | Required |
| --- | --- | :-: |
| `name` | string | ✓ |
| `description` | string |  |
| `icon` | string |  |
| `color` | string |  |
| `systemPrompt` | string |  |
| `instructions` | string |  |
| `llm` | LLMConfig | ✓ |
| `browser` | BrowserConfig |  |
| `toolPermissions` | object \| null |  |
| `requireApprovalForSensitiveActions` | boolean |  |

#### AgentOut

| Field | Type | Required |
| --- | --- | :-: |
| `name` | string | ✓ |
| `description` | string |  |
| `icon` | string |  |
| `color` | string |  |
| `systemPrompt` | string |  |
| `instructions` | string |  |
| `id` | string | ✓ |
| `status` | AgentStatus | ✓ |
| `llm` | LLMConfig | ✓ |
| `browser` | BrowserConfig | ✓ |
| `toolPermissions` | object | ✓ |
| `requireApprovalForSensitiveActions` | boolean | ✓ |
| `stats` | AgentStats | ✓ |
| `lastExecutionAt` | string \| null | ✓ |
| `createdById` | string \| null | ✓ |
| `createdAt` | string | ✓ |
| `updatedAt` | string | ✓ |
| `archivedAt` | string \| null | ✓ |

#### AgentPerformance

| Field | Type | Required |
| --- | --- | :-: |
| `agentId` | string | ✓ |
| `name` | string | ✓ |
| `executions` | integer | ✓ |
| `completed` | integer | ✓ |
| `failed` | integer | ✓ |
| `successRate` | number \| null | ✓ |
| `avgDurationSeconds` | number \| null | ✓ |
| `inputTokens` | integer \| null | ✓ |
| `outputTokens` | integer \| null | ✓ |

#### AgentStats

| Field | Type | Required |
| --- | --- | :-: |
| `executionsTotal` | integer |  |
| `executionsCompleted` | integer |  |
| `executionsFailed` | integer |  |
| `running` | integer |  |
| `avgDurationSeconds` | number \| null |  |
| `successRate` | number \| null |  |

#### AgentUpdate

| Field | Type | Required |
| --- | --- | :-: |
| `name` | string \| null |  |
| `description` | string \| null |  |
| `icon` | string \| null |  |
| `color` | string \| null |  |
| `systemPrompt` | string \| null |  |
| `instructions` | string \| null |  |
| `llm` | LLMConfig \| null |  |
| `browser` | BrowserConfig \| null |  |
| `toolPermissions` | object \| null |  |
| `requireApprovalForSensitiveActions` | boolean \| null |  |

#### ArtifactOut

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `executionId` | string | ✓ |
| `kind` | ArtifactKind | ✓ |
| `name` | string | ✓ |
| `contentType` | string | ✓ |
| `sizeBytes` | integer | ✓ |
| `sha256` | string | ✓ |
| `step` | integer \| null | ✓ |
| `meta` | object | ✓ |
| `description` | string \| null | ✓ |
| `createdAt` | string | ✓ |

#### AuthResponse

| Field | Type | Required |
| --- | --- | :-: |
| `user` | UserOut | ✓ |
| `workspaces` | WorkspaceSummary[] | ✓ |
| `tokens` | TokenPair | ✓ |

#### BrowserConfig

| Field | Type | Required |
| --- | --- | :-: |
| `browser` | `chromium` |  |
| `headless` | boolean |  |
| `navigationTimeoutMs` | integer |  |
| `actionTimeoutMs` | integer |  |
| `persistSession` | boolean |  |
| `captureScreenshots` | boolean |  |
| `viewport` | Viewport |  |
| `maxBrowserActions` | integer |  |

#### BrowserSessionOut

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `executionId` | string | ✓ |
| `agentId` | string \| null | ✓ |
| `status` | BrowserSessionStatus | ✓ |
| `runtime` | string | ✓ |
| `browser` | string | ✓ |
| `headless` | boolean | ✓ |
| `viewport` | object | ✓ |
| `currentUrl` | string \| null | ✓ |
| `pageTitle` | string \| null | ✓ |
| `takeoverById` | string \| null | ✓ |
| `persistentProfile` | boolean |  |
| `startedAt` | string \| null | ✓ |
| `endedAt` | string \| null | ✓ |
| `error` | string \| null | ✓ |
| `createdAt` | string | ✓ |
| `liveViewAvailable` | boolean |  |

#### ChangePasswordRequest

| Field | Type | Required |
| --- | --- | :-: |
| `currentPassword` | string \| null |  |
| `newPassword` | string | ✓ |

#### Condition

| Field | Type | Required |
| --- | --- | :-: |
| `path` | string | ✓ |
| `op` | `eq` \| `ne` \| `gt` \| `gte` \| `lt` \| `lte` \| `contains` \| `exists` \| `not_exists` | ✓ |
| `value` | any |  |

#### ControlAccepted

| Field | Type | Required |
| --- | --- | :-: |
| `accepted` | boolean |  |
| `action` | string | ✓ |
| `status` | ExecutionStatus | ✓ |
| `applied` | boolean |  |

#### ControlRequest

| Field | Type | Required |
| --- | --- | :-: |
| `action` | `pause` \| `resume` \| `stop` \| `approve` \| `reject` \| `takeover` \| `release` | ✓ |
| `reason` | string \| null |  |

#### ConversationCreate

| Field | Type | Required |
| --- | --- | :-: |
| `agentId` | string \| null |  |
| `title` | string \| null |  |

#### ConversationDetail

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `title` | string | ✓ |
| `agentId` | string \| null | ✓ |
| `createdAt` | string | ✓ |
| `updatedAt` | string | ✓ |
| `lastMessageAt` | string | ✓ |
| `lastStatus` | ExecutionStatus \| null |  |
| `turns` | TurnOut[] | ✓ |
| `browser` | KeptBrowserOut \| null |  |

#### ConversationOut

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `title` | string | ✓ |
| `agentId` | string \| null | ✓ |
| `createdAt` | string | ✓ |
| `updatedAt` | string | ✓ |
| `lastMessageAt` | string | ✓ |
| `lastStatus` | ExecutionStatus \| null |  |

#### ConversationUpdate

| Field | Type | Required |
| --- | --- | :-: |
| `agentId` | string \| null |  |
| `title` | string \| null |  |

#### CredentialCreate

| Field | Type | Required |
| --- | --- | :-: |
| `provider` | string | ✓ |
| `name` | string | ✓ |
| `apiKey` | string \| null |  |
| `baseUrl` | string \| null |  |
| `defaultModel` | string \| null |  |
| `isDefault` | boolean |  |
| `testConnection` | boolean |  |

#### CredentialOut

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `provider` | string | ✓ |
| `name` | string | ✓ |
| `maskedKey` | string | ✓ |
| `baseUrl` | string \| null | ✓ |
| `defaultModel` | string \| null | ✓ |
| `isDefault` | boolean | ✓ |
| `status` | CredentialStatus | ✓ |
| `lastTestedAt` | string \| null | ✓ |
| `lastError` | string \| null | ✓ |
| `lastUsedAt` | string \| null | ✓ |
| `rotatedAt` | string \| null | ✓ |
| `createdAt` | string | ✓ |
| `agentCount` | integer |  |

#### CredentialTestResult

| Field | Type | Required |
| --- | --- | :-: |
| `ok` | boolean | ✓ |
| `status` | CredentialStatus | ✓ |
| `errorCode` | string \| null |  |
| `message` | string | ✓ |
| `latencyMs` | integer \| null |  |

#### CredentialUpdate

| Field | Type | Required |
| --- | --- | :-: |
| `name` | string \| null |  |
| `apiKey` | string \| null |  |
| `baseUrl` | string \| null |  |
| `defaultModel` | string \| null |  |
| `isDefault` | boolean \| null |  |

#### DailyPoint

| Field | Type | Required |
| --- | --- | :-: |
| `date` | string | ✓ |
| `executions` | integer | ✓ |
| `succeeded` | integer | ✓ |
| `failed` | integer | ✓ |
| `cancelled` | integer | ✓ |
| `avgDurationSeconds` | number \| null | ✓ |
| `inputTokens` | integer \| null | ✓ |
| `outputTokens` | integer \| null | ✓ |
| `costUsd` | string \| null | ✓ |

#### EdgeIn

| Field | Type | Required |
| --- | --- | :-: |
| `source` | string | ✓ |
| `target` | string | ✓ |
| `kind` | WorkflowEdgeKind |  |
| `condition` | Condition \| null |  |

#### EdgeOut

| Field | Type | Required |
| --- | --- | :-: |
| `source` | string | ✓ |
| `target` | string | ✓ |
| `kind` | WorkflowEdgeKind | ✓ |
| `condition` | object \| null | ✓ |

#### ExecutionDetail

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `taskId` | string | ✓ |
| `agentId` | string | ✓ |
| `workflowExecutionId` | string \| null | ✓ |
| `retryOfId` | string \| null | ✓ |
| `attempt` | integer | ✓ |
| `status` | ExecutionStatus | ✓ |
| `trigger` | ExecutionTrigger | ✓ |
| `queuedAt` | string \| null | ✓ |
| `startedAt` | string \| null | ✓ |
| `completedAt` | string \| null | ✓ |
| `durationMs` | integer \| null | ✓ |
| `totalSteps` | integer | ✓ |
| `inputTokens` | integer \| null | ✓ |
| `outputTokens` | integer \| null | ✓ |
| `costUsd` | string \| null | ✓ |
| `provider` | string \| null | ✓ |
| `model` | string \| null | ✓ |
| `errorCode` | string \| null | ✓ |
| `errorMessage` | string \| null | ✓ |
| `createdAt` | string | ✓ |
| `taskName` | string \| null |  |
| `currentUrl` | string \| null |  |
| `progress` | object \| null |  |
| `output` | object \| null | ✓ |
| `state` | object | ✓ |
| `configSnapshot` | object | ✓ |
| `browserSessionId` | string \| null |  |

#### ExecutionEventOut

| Field | Type | Required |
| --- | --- | :-: |
| `event` | string | ✓ |
| `executionId` | string | ✓ |
| `seq` | integer | ✓ |
| `timestamp` | string | ✓ |
| `data` | object | ✓ |

#### ExecutionLogOut

| Field | Type | Required |
| --- | --- | :-: |
| `id` | integer | ✓ |
| `level` | LogLevel | ✓ |
| `source` | string | ✓ |
| `message` | string | ✓ |
| `data` | object \| null | ✓ |
| `createdAt` | string | ✓ |

#### ExecutionOut

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `taskId` | string | ✓ |
| `agentId` | string | ✓ |
| `workflowExecutionId` | string \| null | ✓ |
| `retryOfId` | string \| null | ✓ |
| `attempt` | integer | ✓ |
| `status` | ExecutionStatus | ✓ |
| `trigger` | ExecutionTrigger | ✓ |
| `queuedAt` | string \| null | ✓ |
| `startedAt` | string \| null | ✓ |
| `completedAt` | string \| null | ✓ |
| `durationMs` | integer \| null | ✓ |
| `totalSteps` | integer | ✓ |
| `inputTokens` | integer \| null | ✓ |
| `outputTokens` | integer \| null | ✓ |
| `costUsd` | string \| null | ✓ |
| `provider` | string \| null | ✓ |
| `model` | string \| null | ✓ |
| `errorCode` | string \| null | ✓ |
| `errorMessage` | string \| null | ✓ |
| `createdAt` | string | ✓ |
| `taskName` | string \| null |  |
| `currentUrl` | string \| null |  |
| `progress` | object \| null |  |

#### IdentityOut

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `provider` | string | ✓ |
| `providerName` | string | ✓ |
| `email` | string \| null | ✓ |
| `createdAt` | string | ✓ |
| `lastUsedAt` | string \| null | ✓ |

#### IntegrationOut

| Field | Type | Required |
| --- | --- | :-: |
| `provider` | ProviderOut | ✓ |
| `status` | string | ✓ |
| `credentialCount` | integer | ✓ |

#### InvitationOut

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `email` | string | ✓ |
| `role` | Role | ✓ |
| `expiresAt` | string | ✓ |
| `createdAt` | string | ✓ |

#### InviteRequest

| Field | Type | Required |
| --- | --- | :-: |
| `email` | string | ✓ |
| `role` | Role |  |

#### InviteResult

| Field | Type | Required |
| --- | --- | :-: |
| `status` | string | ✓ |
| `member` | MemberOut \| null |  |
| `invitation` | InvitationOut \| null |  |

#### KeptBrowserOut

| Field | Type | Required |
| --- | --- | :-: |
| `sessionId` | string | ✓ |
| `status` | string | ✓ |
| `idleUntil` | string | ✓ |
| `currentUrl` | string \| null | ✓ |
| `pageTitle` | string \| null | ✓ |
| `controlledByMe` | boolean | ✓ |
| `liveViewAvailable` | boolean | ✓ |

#### LLMConfig

| Field | Type | Required |
| --- | --- | :-: |
| `provider` | string | ✓ |
| `model` | string | ✓ |
| `credentialId` | string \| null |  |
| `temperature` | number |  |
| `maxTokens` | integer \| null |  |
| `maxSteps` | integer |  |
| `maxTokenBudget` | integer \| null |  |

#### LimitPatch

| Field | Type | Required |
| --- | --- | :-: |
| `maxConcurrentExecutions` | integer \| null |  |
| `maxExecutionTimeoutSeconds` | integer \| null |  |
| `monthlyTokenBudget` | integer \| null |  |

#### LimitSettings

| Field | Type | Required |
| --- | --- | :-: |
| `maxConcurrentExecutions` | integer | ✓ |
| `maxExecutionTimeoutSeconds` | integer | ✓ |
| `monthlyTokenBudget` | integer \| null |  |

#### LiveViewOut

| Field | Type | Required |
| --- | --- | :-: |
| `url` | string | ✓ |
| `mode` | `view` \| `control` | ✓ |
| `expiresAt` | string | ✓ |

#### LiveViewRequest

| Field | Type | Required |
| --- | --- | :-: |
| `mode` | `view` \| `control` |  |

#### LoginRequest

| Field | Type | Required |
| --- | --- | :-: |
| `email` | string | ✓ |
| `password` | string | ✓ |

#### LogoutRequest

| Field | Type | Required |
| --- | --- | :-: |
| `refreshToken` | string | ✓ |

#### MemberOut

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `userId` | string | ✓ |
| `email` | string | ✓ |
| `fullName` | string | ✓ |
| `role` | Role | ✓ |
| `joinedAt` | string | ✓ |
| `lastActiveAt` | string \| null | ✓ |

#### Message

| Field | Type | Required |
| --- | --- | :-: |
| `message` | string | ✓ |

#### MessageCreate

| Field | Type | Required |
| --- | --- | :-: |
| `content` | string | ✓ |
| `agentId` | string \| null |  |

#### MfaChallenge

| Field | Type | Required |
| --- | --- | :-: |
| `mfaRequired` | boolean |  |
| `mfaToken` | string | ✓ |
| `userEmail` | string | ✓ |

#### MfaCodeRequest

| Field | Type | Required |
| --- | --- | :-: |
| `code` | string | ✓ |

#### MfaDisableRequest

| Field | Type | Required |
| --- | --- | :-: |
| `password` | string \| null |  |
| `code` | string | ✓ |

#### MfaLoginRequest

| Field | Type | Required |
| --- | --- | :-: |
| `mfaToken` | string | ✓ |
| `code` | string | ✓ |

#### MfaSetupOut

| Field | Type | Required |
| --- | --- | :-: |
| `secret` | string | ✓ |
| `otpauthUri` | string | ✓ |

#### MfaStatusOut

| Field | Type | Required |
| --- | --- | :-: |
| `enabled` | boolean | ✓ |
| `enabledAt` | string \| null | ✓ |
| `recoveryCodesRemaining` | integer | ✓ |

#### ModelInfo

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `name` | string | ✓ |
| `contextWindow` | integer \| null |  |
| `supportsTools` | boolean |  |

#### NodeIn

| Field | Type | Required |
| --- | --- | :-: |
| `key` | string | ✓ |
| `name` | string | ✓ |
| `agentId` | string | ✓ |
| `instructions` | string | ✓ |
| `targetUrl` | string \| null |  |
| `inputMapping` | object |  |
| `outputFormat` | OutputFormat |  |
| `outputSchema` | object \| null |  |
| `timeoutSeconds` | integer |  |

#### NodeOut

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `key` | string | ✓ |
| `name` | string | ✓ |
| `agentId` | string | ✓ |
| `instructions` | string | ✓ |
| `targetUrl` | string \| null | ✓ |
| `inputMapping` | object | ✓ |
| `outputFormat` | OutputFormat | ✓ |
| `outputSchema` | object \| null | ✓ |
| `timeoutSeconds` | integer | ✓ |
| `position` | integer | ✓ |

#### NotificationPatch

| Field | Type | Required |
| --- | --- | :-: |
| `taskFailures` | boolean \| null |  |
| `approvalRequests` | boolean \| null |  |
| `weeklyDigest` | boolean \| null |  |

#### NotificationSettings

| Field | Type | Required |
| --- | --- | :-: |
| `taskFailures` | boolean |  |
| `approvalRequests` | boolean |  |
| `weeklyDigest` | boolean |  |

#### OverviewOut

| Field | Type | Required |
| --- | --- | :-: |
| `totalAgents` | integer | ✓ |
| `activeAgents` | integer | ✓ |
| `totalTasks` | integer | ✓ |
| `tasksCompleted` | integer | ✓ |
| `tasksFailed` | integer | ✓ |
| `executionsRunning` | integer | ✓ |
| `liveBrowserSessions` | integer | ✓ |
| `totalBrowserSessions` | integer | ✓ |

#### Page_AgentOut_

| Field | Type | Required |
| --- | --- | :-: |
| `items` | AgentOut[] | ✓ |
| `total` | integer | ✓ |
| `page` | integer | ✓ |
| `pageSize` | integer | ✓ |

#### Page_BrowserSessionOut_

| Field | Type | Required |
| --- | --- | :-: |
| `items` | BrowserSessionOut[] | ✓ |
| `total` | integer | ✓ |
| `page` | integer | ✓ |
| `pageSize` | integer | ✓ |

#### Page_ConversationOut_

| Field | Type | Required |
| --- | --- | :-: |
| `items` | ConversationOut[] | ✓ |
| `total` | integer | ✓ |
| `page` | integer | ✓ |
| `pageSize` | integer | ✓ |

#### Page_ExecutionOut_

| Field | Type | Required |
| --- | --- | :-: |
| `items` | ExecutionOut[] | ✓ |
| `total` | integer | ✓ |
| `page` | integer | ✓ |
| `pageSize` | integer | ✓ |

#### Page_TaskOut_

| Field | Type | Required |
| --- | --- | :-: |
| `items` | TaskOut[] | ✓ |
| `total` | integer | ✓ |
| `page` | integer | ✓ |
| `pageSize` | integer | ✓ |

#### Page_WorkflowExecutionOut_

| Field | Type | Required |
| --- | --- | :-: |
| `items` | WorkflowExecutionOut[] | ✓ |
| `total` | integer | ✓ |
| `page` | integer | ✓ |
| `pageSize` | integer | ✓ |

#### Page_WorkflowOut_

| Field | Type | Required |
| --- | --- | :-: |
| `items` | WorkflowOut[] | ✓ |
| `total` | integer | ✓ |
| `page` | integer | ✓ |
| `pageSize` | integer | ✓ |

#### PasswordResetConfirm

| Field | Type | Required |
| --- | --- | :-: |
| `token` | string | ✓ |
| `newPassword` | string | ✓ |

#### PasswordResetRequest

| Field | Type | Required |
| --- | --- | :-: |
| `email` | string | ✓ |

#### ProfileUpdate

| Field | Type | Required |
| --- | --- | :-: |
| `fullName` | string \| null |  |
| `avatarUrl` | string \| null |  |
| `emailNotifications` | boolean \| null |  |

#### ProviderOut

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `name` | string | ✓ |
| `description` | string | ✓ |
| `requiresApiKey` | boolean | ✓ |
| `supportsBaseUrl` | boolean | ✓ |
| `defaultBaseUrl` | string \| null | ✓ |
| `keyPrefix` | string \| null | ✓ |
| `models` | ModelInfo[] | ✓ |

#### ProviderUsage

| Field | Type | Required |
| --- | --- | :-: |
| `provider` | string \| null | ✓ |
| `model` | string \| null | ✓ |
| `executions` | integer | ✓ |
| `inputTokens` | integer \| null | ✓ |
| `outputTokens` | integer \| null | ✓ |
| `costUsd` | string \| null | ✓ |

#### RecoveryCodesOut

| Field | Type | Required |
| --- | --- | :-: |
| `recoveryCodes` | string[] | ✓ |

#### RefreshRequest

| Field | Type | Required |
| --- | --- | :-: |
| `refreshToken` | string | ✓ |

#### RegisterRequest

| Field | Type | Required |
| --- | --- | :-: |
| `email` | string | ✓ |
| `password` | string | ✓ |
| `fullName` | string | ✓ |
| `workspaceName` | string \| null |  |

#### RoleUpdate

| Field | Type | Required |
| --- | --- | :-: |
| `role` | Role | ✓ |

#### ScheduleRequest

| Field | Type | Required |
| --- | --- | :-: |
| `scheduledAt` | string | ✓ |

#### SecurityPatch

| Field | Type | Required |
| --- | --- | :-: |
| `requireApprovalForSensitiveActions` | boolean \| null |  |
| `allowJsExecution` | boolean \| null |  |
| `allowedDomains` | string[] \| null |  |

#### SecuritySettings

| Field | Type | Required |
| --- | --- | :-: |
| `requireApprovalForSensitiveActions` | boolean |  |
| `allowJsExecution` | boolean |  |
| `allowedDomains` | string[] |  |

#### SignedUrlOut

| Field | Type | Required |
| --- | --- | :-: |
| `url` | string | ✓ |
| `expiresAt` | string | ✓ |

#### SsoAuthorizeOut

| Field | Type | Required |
| --- | --- | :-: |
| `authorizationUrl` | string | ✓ |
| `state` | string | ✓ |

#### SsoCallbackRequest

| Field | Type | Required |
| --- | --- | :-: |
| `code` | string | ✓ |
| `state` | string | ✓ |

#### SsoProviderOut

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `name` | string | ✓ |

#### SummaryOut

| Field | Type | Required |
| --- | --- | :-: |
| `rangeStart` | string | ✓ |
| `rangeEnd` | string | ✓ |
| `totals` | Totals | ✓ |
| `daily` | DailyPoint[] | ✓ |
| `providers` | ProviderUsage[] | ✓ |
| `agents` | AgentPerformance[] | ✓ |

#### TaskCreate

| Field | Type | Required |
| --- | --- | :-: |
| `name` | string | ✓ |
| `description` | string |  |
| `instructions` | string | ✓ |
| `targetUrl` | string \| null |  |
| `agentId` | string | ✓ |
| `inputs` | TaskInputIn[] |  |
| `priority` | TaskPriority |  |
| `maxRetries` | integer |  |
| `timeoutSeconds` | integer |  |
| `outputFormat` | OutputFormat |  |
| `outputSchema` | object \| null |  |
| `scheduledAt` | string \| null |  |
| `runImmediately` | boolean |  |

#### TaskInputIn

| Field | Type | Required |
| --- | --- | :-: |
| `key` | string | ✓ |
| `value` | string |  |

#### TaskInputOut

| Field | Type | Required |
| --- | --- | :-: |
| `key` | string | ✓ |
| `value` | string | ✓ |

#### TaskOut

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `name` | string | ✓ |
| `description` | string | ✓ |
| `instructions` | string | ✓ |
| `targetUrl` | string \| null | ✓ |
| `agentId` | string | ✓ |
| `inputs` | TaskInputOut[] | ✓ |
| `priority` | TaskPriority | ✓ |
| `maxRetries` | integer | ✓ |
| `timeoutSeconds` | integer | ✓ |
| `outputFormat` | OutputFormat | ✓ |
| `outputSchema` | object \| null | ✓ |
| `scheduledAt` | string \| null | ✓ |
| `status` | TaskStatus | ✓ |
| `lastExecutionId` | string \| null | ✓ |
| `lastExecution` | ExecutionOut \| null |  |
| `createdById` | string \| null | ✓ |
| `createdAt` | string | ✓ |
| `updatedAt` | string | ✓ |

#### TaskOutput

| Field | Type | Required |
| --- | --- | :-: |
| `executionId` | string | ✓ |
| `format` | OutputFormat | ✓ |
| `content` | string \| null | ✓ |
| `data` | any |  |
| `completedAt` | string \| null | ✓ |

#### TaskUpdate

| Field | Type | Required |
| --- | --- | :-: |
| `name` | string \| null |  |
| `description` | string \| null |  |
| `instructions` | string \| null |  |
| `targetUrl` | string \| null |  |
| `agentId` | string \| null |  |
| `inputs` | TaskInputIn[] \| null |  |
| `priority` | TaskPriority \| null |  |
| `maxRetries` | integer \| null |  |
| `timeoutSeconds` | integer \| null |  |
| `outputFormat` | OutputFormat \| null |  |
| `outputSchema` | object \| null |  |

#### TokenPair

| Field | Type | Required |
| --- | --- | :-: |
| `accessToken` | string | ✓ |
| `accessTokenExpiresAt` | string | ✓ |
| `refreshToken` | string | ✓ |
| `refreshTokenExpiresAt` | string | ✓ |
| `tokenType` | string |  |

#### Totals

| Field | Type | Required |
| --- | --- | :-: |
| `executions` | integer | ✓ |
| `succeeded` | integer | ✓ |
| `failed` | integer | ✓ |
| `cancelled` | integer | ✓ |
| `avgDurationSeconds` | number \| null | ✓ |
| `inputTokens` | integer \| null | ✓ |
| `outputTokens` | integer \| null | ✓ |
| `costUsd` | string \| null | ✓ |
| `browserSeconds` | integer | ✓ |

#### TurnExecution

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `status` | ExecutionStatus | ✓ |
| `startedAt` | string \| null | ✓ |
| `completedAt` | string \| null | ✓ |
| `durationMs` | integer \| null | ✓ |
| `totalSteps` | integer | ✓ |
| `errorCode` | string \| null | ✓ |
| `errorMessage` | string \| null | ✓ |
| `output` | object \| null | ✓ |
| `browserSessionId` | string \| null | ✓ |
| `awaiting` | object \| null |  |

#### TurnOut

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `content` | string | ✓ |
| `agentId` | string \| null | ✓ |
| `agentName` | string \| null | ✓ |
| `taskId` | string \| null | ✓ |
| `createdAt` | string | ✓ |
| `execution` | TurnExecution \| null | ✓ |

#### UserOut

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `email` | string | ✓ |
| `fullName` | string | ✓ |
| `avatarUrl` | string \| null | ✓ |
| `createdAt` | string | ✓ |
| `lastLoginAt` | string \| null | ✓ |
| `hasPassword` | boolean | ✓ |
| `mfaEnabled` | boolean | ✓ |
| `emailNotifications` | boolean | ✓ |

#### Viewport

| Field | Type | Required |
| --- | --- | :-: |
| `width` | integer |  |
| `height` | integer |  |

#### WorkflowConfig

| Field | Type | Required |
| --- | --- | :-: |
| `stopOnFailure` | boolean |  |
| `maxNodeRuns` | integer |  |

#### WorkflowCreate

| Field | Type | Required |
| --- | --- | :-: |
| `name` | string | ✓ |
| `description` | string |  |
| `config` | WorkflowConfig |  |
| `inputSchema` | object \| null |  |
| `nodes` | NodeIn[] | ✓ |
| `edges` | EdgeIn[] |  |

#### WorkflowExecutionOut

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `workflowId` | string | ✓ |
| `status` | WorkflowExecutionStatus | ✓ |
| `input` | object | ✓ |
| `nodeResults` | object | ✓ |
| `path` | string[] | ✓ |
| `currentNodeKey` | string \| null | ✓ |
| `errorMessage` | string \| null | ✓ |
| `startedAt` | string \| null | ✓ |
| `completedAt` | string \| null | ✓ |
| `createdAt` | string | ✓ |
| `executions` | ExecutionOut[] |  |

#### WorkflowOut

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `name` | string | ✓ |
| `description` | string | ✓ |
| `status` | WorkflowStatus | ✓ |
| `config` | WorkflowConfig | ✓ |
| `inputSchema` | object \| null | ✓ |
| `nodes` | NodeOut[] | ✓ |
| `edges` | EdgeOut[] | ✓ |
| `runCount` | integer |  |
| `lastRun` | WorkflowRunSummary \| null |  |
| `createdById` | string \| null | ✓ |
| `createdAt` | string | ✓ |
| `updatedAt` | string | ✓ |

#### WorkflowRunRequest

| Field | Type | Required |
| --- | --- | :-: |
| `input` | object |  |

#### WorkflowRunSummary

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `status` | WorkflowExecutionStatus | ✓ |
| `startedAt` | string \| null | ✓ |
| `completedAt` | string \| null | ✓ |
| `createdAt` | string | ✓ |

#### WorkflowUpdate

| Field | Type | Required |
| --- | --- | :-: |
| `name` | string \| null |  |
| `description` | string \| null |  |
| `config` | WorkflowConfig \| null |  |
| `inputSchema` | object \| null |  |
| `nodes` | NodeIn[] \| null |  |
| `edges` | EdgeIn[] \| null |  |

#### WorkspaceCreate

| Field | Type | Required |
| --- | --- | :-: |
| `name` | string | ✓ |

#### WorkspaceOut

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `name` | string | ✓ |
| `slug` | string | ✓ |
| `plan` | string | ✓ |
| `role` | Role | ✓ |
| `createdAt` | string | ✓ |

#### WorkspaceSettingsOut

| Field | Type | Required |
| --- | --- | :-: |
| `timezone` | string |  |
| `defaultProvider` | string \| null |  |
| `defaultModel` | string \| null |  |
| `defaultCredentialId` | string \| null |  |
| `notifications` | NotificationSettings | ✓ |
| `limits` | LimitSettings | ✓ |
| `security` | SecuritySettings | ✓ |

#### WorkspaceSettingsPatch

| Field | Type | Required |
| --- | --- | :-: |
| `timezone` | string \| null |  |
| `defaultProvider` | string \| null |  |
| `defaultModel` | string \| null |  |
| `defaultCredentialId` | string \| null |  |
| `notifications` | NotificationPatch \| null |  |
| `limits` | LimitPatch \| null |  |
| `security` | SecurityPatch \| null |  |

#### WorkspaceSummary

| Field | Type | Required |
| --- | --- | :-: |
| `id` | string | ✓ |
| `name` | string | ✓ |
| `slug` | string | ✓ |
| `plan` | string | ✓ |
| `role` | Role | ✓ |

#### WorkspaceUpdate

| Field | Type | Required |
| --- | --- | :-: |
| `name` | string \| null |  |
| `slug` | string \| null |  |

