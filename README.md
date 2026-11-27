# Agentline — Multi-agent browser automation (frontend)

Frontend for a platform where users create AI agents, connect their own LLM API keys, give them browser
tasks (mostly through chat), and watch them operate real websites.

Every screen shows real data from the FastAPI backend in `backend/`; there is no demo or sample data.
The backend must be running: see `backend/README.md` (`cd infrastructure && docker compose up -d`).

## Stack

Next.js 16 (App Router, Cache Components) · TypeScript (strict) · Tailwind CSS 4 · shadcn/ui (Radix) ·
Lucide · Recharts · React Hook Form + Zod · Zustand · TanStack Query · Framer Motion

## Getting started

```bash
npm install
npm run dev        # http://localhost:3000 → redirects to /dashboard
npm run build      # production build + type check
npm run lint
```

Copy `.env.example` to `.env.local`, set the three backend URLs (`BACKEND_API_URL`,
`NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_WS_URL`) and add this app's origin to the backend's `CORS_ORIGINS`.
Set them **before `next build`**: some pages are prerendered with them. Without them the app shows a
"backend isn't configured" message.

### Chat (`/dashboard/chat`): the main way to use the app

Pick an agent, say what you want done ("collect the first 5 book prices on books.toscrape.com as a table"),
and watch it happen: the agent's steps stream into the chat while its **real browser** is streamed live in
the side panel (noVNC, view-only). Afterwards the panel shows the final page.

- Each message runs as a real task execution on the worker. Follow-ups get the earlier turns as context
  (fenced as untrusted data, since results can contain web-page text). One run at a time per chat.
- When the agent asks for help, reply in the chat, or **take control** of the browser yourself and hand it
  back. Sensitive actions (purchases, submissions, deletions) and CAPTCHAs wait for your approval.
- Pause / resume / stop / take control are in the panel's toolbar.
- No agent yet? "Create an agent" asks for a provider, model and API key (tested before saving).
- Needs `BACKEND_API_URL`, `NEXT_PUBLIC_API_BASE_URL` and `NEXT_PUBLIC_WS_URL` (e.g.
  `ws://localhost:8080/api/v1/ws`), and the frontend origin in the backend's `CORS_ORIGINS`. The browser
  calls the API directly with the user's 15-minute access token, so per-client rate limits stay per client.
- Chats are private to the user who started them.

### Accounts (sign up, sign in, password reset)

Accounts use `BACKEND_API_URL` (server-only, e.g. `http://localhost:8080/api/v1` with the Docker Compose
stack). Every `/dashboard` page requires signing in.

| Route | Page |
| --- | --- |
| `/login` · `/signup` | Sign in / create an account (and a first workspace) |
| `/forgot-password` · `/reset-password?token=…` | Request a reset link / choose a new password |

How it works:
- The browser only talks to the app's own `/api/auth/*` route handlers, which call the FastAPI auth API.
  The refresh token is kept in an **httpOnly** cookie that page scripts can't read; the 15-minute access
  token is in an httpOnly cookie too and is handed to client code only for API/WebSocket calls.
- `src/proxy.ts` sends signed-out visitors from `/dashboard/*` to `/login?next=…` (and signed-in ones away
  from `/login` / `/signup`). `AuthProvider` then verifies the session with the backend, refreshes the access
  token a minute before it expires, and returns to `/login` when the session ends.
- Mutating auth routes reject other origins (plus `SameSite=Lax` cookies). `?next=` only accepts same-site paths.
- Reset emails go through the backend mailer. Locally (`MAIL_BACKEND=console`) they aren't delivered;
  configure SMTP (for example a local Mailpit) to receive them.

## Routes

| Route | Page |
| --- | --- |
| `/login` · `/signup` · `/forgot-password` · `/reset-password` | Accounts (see above) |
| `/dashboard` | Overview: stats, charts, recent runs, sessions, activity |
| `/dashboard/agents` · `/new` · `/[id]` · `/[id]/edit` | Agent list, 5-step agent builder, agent details |
| `/dashboard/tasks` · `/new` | Task manager and task creation |
| `/dashboard/sessions` · `/[id]` | Browser sessions and the live monitoring view |
| `/dashboard/workflows` | Multi-agent workflows with pipeline previews |
| `/dashboard/integrations` · `/api-keys` | LLM providers and credential management |
| `/dashboard/history` · `/[id]` | Execution history and run details |
| `/dashboard/analytics` | Usage & analytics |
| `/dashboard/chat` | Chat with agents, with their live browser alongside |
| `/dashboard/settings/*` | General, profile, team, notifications, security (agent safety, password), usage limits |

## Architecture

```
src/
  app/                 Routes (server components export metadata, render client views)
    api/auth/          Sign-in route handlers (keep the refresh token in an httpOnly cookie)
  components/
    ui/                shadcn/ui primitives
    auth/              Login/sign-up forms, AuthProvider (session, workspace, token refresh)
    chat/              Chat, live browser (noVNC), run steps, approvals
    layout/            Sidebar, top bar, command palette, notifications
    shared/            Status badges, page header, empty/error states, screenshot images
    <domain>/          Feature components (agents, tasks, sessions, history, settings, ...)
  hooks/api/           TanStack Query hooks per domain (call `api`)
  hooks/backend/       Chat, run event stream (WebSocket) and live-view hooks
  hooks/use-realtime-sync.ts   Workspace event stream -> query invalidation
  lib/
    api/               `api`: the UI's data interface (types.ts), implemented against FastAPI (backend.ts)
    backend/           Authenticated fetch client, session bridge, backend response types
    catalog.ts         Provider display names, tool descriptions (models come from the backend)
  stores/              Zustand UI state (sidebar, view mode, selected workspace)
  types/               Domain types used by the UI
```

### How data flows

- `src/lib/api/backend.ts` calls the FastAPI endpoints and maps responses into `src/types`. Nothing is
  invented: values the backend doesn't have are shown as empty or "—".
- Requests go from the browser straight to the API with the user's 15-minute access token and the selected
  workspace (`X-Workspace-Id`). An expired token is refreshed once and the request retried.
- Live updates: `useRealtimeSync` subscribes to `/ws/workspace` (run lifecycle events) and refreshes the
  affected queries. Chat and the session monitor stream one run's events from `/ws/executions/{id}`.
- The live browser is the agent's real Chromium, streamed with noVNC through the backend's authenticated
  live-view proxy (single-use tokens). "Take control" switches to the interactive stream.
- Notifications are derived from real runs (waiting for approval, failed in the last 7 days), filtered by
  the workspace's notification settings. Read/unread state is remembered per browser.

### Not available (and not shown)

Billing, two-factor auth, IP allowlists and email notifications have no backend, so they aren't in the UI.
The monthly token budget is stored and shown against usage, but not enforced yet.
