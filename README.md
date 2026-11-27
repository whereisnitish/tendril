<div align="center">

<img src="public/tendril.svg" alt="" width="72" height="72" />

# Tendril

**Self-hosted AI agents that use a real browser. Tell them what to do in chat, then watch them work live.**

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![CI](https://github.com/whereisnitish/tendril/actions/workflows/ci.yml/badge.svg)](https://github.com/whereisnitish/tendril/actions/workflows/ci.yml)

</div>

Tendril is an open-source platform for browser automation with AI agents. You create agents, connect
your own LLM API key (OpenAI, Anthropic, Gemini, OpenRouter or a local Ollama), and give them tasks in
plain language: *"collect every quote and author from the first two pages of quotes.toscrape.com as a
table"*. Each run gets its own isolated Chromium, streamed live next to the chat, so you can see each
step, pause it, or take over the mouse and keyboard yourself.

<!-- Screenshot: add docs/images/chat.png (chat on the left, live browser on the right) and uncomment.
<p align="center"><img src="docs/images/chat.png" alt="Tendril chat with an agent's live browser beside it" /></p>
-->

## Features

- **Chat with your agents.** Ask, follow up, and refine. Results come back as text, tables (CSV) or JSON.
- **Live browser view.** The agent's real browser is streamed beside the chat (noVNC). Pause, resume, stop,
  or **take control** and hand it back.
- **Human in the loop.** Purchases, form submissions, deletions and CAPTCHAs wait for your approval; the
  agent can ask you questions mid-run.
- **Bring your own key.** Keys are encrypted at rest, never shown again, and tested before saving. There is no
  shared platform key.
- **Tasks and workflows.** Save tasks with inputs, schedule one for later, or chain agents into multi-step
  workflows.
- **Full run history.** Step timeline, screenshots, logs, token usage and cost for every run.
- **Teams.** Workspaces, invitations and owner / admin / member roles.
- **Isolation by default.** One locked-down container per run, egress through a filtering proxy, and page
  content treated as untrusted input.

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) with Compose v2 (Docker Desktop on Windows and
macOS) and about 4 GB of free RAM: roughly 2 GB for the stack, plus 2 GB for each run in progress.

```bash
git clone https://github.com/whereisnitish/tendril.git
cd tendril
bash setup.sh          # Windows (PowerShell): .\setup.ps1
```

The script writes `infrastructure/.env` with freshly generated secrets, then builds and starts everything.
The first build takes several minutes. Then:

1. Open **http://localhost:3000** and create an account.
2. Go to **Chat**, click **Create an agent**, and pick a provider, a model and your API key.
   [Google AI Studio](https://aistudio.google.com) offers a free Gemini key; `gemini-2.5-flash` is a good start.
3. Ask for something, for example: `Go to https://books.toscrape.com and list the first 10 books with their prices`.

Useful commands (from `infrastructure/`):

```bash
docker compose ps              # what's running
docker compose logs -f worker  # watch agent runs
docker compose down            # stop (data is kept in Docker volumes)
```

<details>
<summary>Manual setup (without the script)</summary>

```bash
cd infrastructure
cp .env.example .env
docker compose run --rm --no-deps api python scripts/generate_key.py   # paste both lines into .env
# also set POSTGRES_PASSWORD in .env
docker compose up -d --build
```

</details>

### Things to try

Practice sites built for automation work best:

| Try | What it shows |
| --- | --- |
| `Open https://example.com and tell me the page heading` | The basic loop |
| `Collect the quotes and authors from the first 2 pages of https://quotes.toscrape.com as a table` | Paging, structured output |
| `Fill in the pizza order form at https://httpbin.org/forms/post and submit it` | Approval before submitting |
| `Log in to https://quotes.toscrape.com/login. Ask me for the username and password` | The agent asking you for input |

Large sites (Google, Amazon, …) often show CAPTCHAs to automated browsers. Tendril does **not** try to
bypass them: the agent stops and asks you to take control.

## How it works

```mermaid
flowchart LR
    U[You, in the browser] -->|HTTPS + WebSocket| W[Web app<br/>Next.js]
    U -->|REST, events, live view| N[nginx]
    W -->|sign-in| N
    N --> A[API<br/>FastAPI]
    A --> P[(Postgres)]
    A --> R[(Redis)]
    R --> K[Workers<br/>Celery + LangGraph]
    K -->|LLM calls with your key| L[OpenAI / Anthropic /<br/>Gemini / Ollama ...]
    K -->|MCP| B[Browser container<br/>Playwright + noVNC]
    B -->|only route out| E[Egress proxy] --> I((Internet))
    N -->|single-use token| V[Live-view proxy] --> B
```

- The **web app** (`/`) is Next.js. It only renders and calls the API; it never runs browsers.
- The **API** (`backend/app`) handles auth, workspaces, agents, tasks, credentials and run history, and
  streams run events over WebSockets.
- **Workers** run each task as a LangGraph agent loop. The model picks browser tools; the worker runs them
  through Playwright MCP in a **fresh container per run**. Sensitive steps pause and wait for a person.
- **Browsers** have no published ports and no direct internet. Traffic goes through a Squid proxy that
  refuses private and metadata addresses. The live view uses short-lived single-use tokens.

More detail: [backend architecture](backend/BACKEND_ARCHITECTURE.md) ·
[API reference](backend/API_CONTRACT.md) · [frontend guide](docs/FRONTEND.md).

## Repository layout

```
src/              Next.js web app (TypeScript)
backend/          FastAPI API, Celery workers, LangGraph orchestration, Alembic migrations, tests
infrastructure/   Docker Compose stack, nginx, browser image, egress proxy, live-view proxy
docs/             Guides
setup.sh/.ps1     One-step local setup
```

## Configuration

All settings live in `infrastructure/.env`; [`.env.example`](infrastructure/.env.example) describes each
one. The ones you're most likely to change:

| Setting | Default | Purpose |
| --- | --- | --- |
| `WEB_PORT` / `HTTP_PORT` | `3000` / `8080` | Published ports for the web app and the API |
| `PUBLIC_APP_URL`, `CORS_ORIGINS` | `http://localhost:3000` | Where the web app is served |
| `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_WS_URL`, `LIVE_VIEW_PUBLIC_BASE` | `localhost:8080` URLs | API URLs as seen from users' browsers (rebuild `web` after changing) |
| `WORKER_CONCURRENCY` | `4` | Simultaneous runs per worker (each run uses about 2 GB of RAM) |
| `MAIL_BACKEND`, `SMTP_*` | `console` | Email for password resets and invitations |
| `STORAGE_BACKEND` | `local` | `minio` for S3-compatible screenshot and file storage |

To serve Tendril on a real domain, put it behind HTTPS and set the URLs above plus `COOKIE_SECURE=true`.
See [production notes](backend/README.md#production-deployment-notes).

## Development

The web app and the API can run outside Docker, with hot reload. See **[CONTRIBUTING.md](CONTRIBUTING.md)**
for the setup, tests and conventions.

```bash
npm install && npm run dev                    # web app on :3000 (needs .env.local, see .env.example)
cd backend && python -m pytest -q             # backend tests: real Postgres and Redis, fake LLM, no paid APIs
```

## Project status

Tendril is young (v0.1). It works end to end, but expect rough edges and breaking changes. Known gaps:

- No recurring schedules, billing, two-factor authentication, SSO or email notifications yet.
- The monthly token budget is shown against usage but not enforced.
- Agent quality depends heavily on the model. Small local models often struggle with multi-step browsing.
- Browsers run as Docker containers on the same host. For untrusted multi-tenant use, run them on a
  separate Docker host (see the production notes).

Ideas and help are welcome. Check the [issues](https://github.com/whereisnitish/tendril/issues) or open one.

## Responsible use

Tendril drives a real browser with your accounts and your key. Respect websites' terms of service and
`robots.txt`, don't use it for spam, credential stuffing or scraping personal data, and review what your
agents are allowed to do (**Settings → Security**). Tendril doesn't bypass CAPTCHAs or other anti-bot
measures.

## Contributing

Bug reports, fixes, docs and features are all welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first, and
please follow the [Code of Conduct](CODE_OF_CONDUCT.md). Report security issues privately as described in
[SECURITY.md](SECURITY.md), not as public issues.

## License

[Apache License 2.0](LICENSE).

## Acknowledgements

Built on [Next.js](https://nextjs.org), [shadcn/ui](https://ui.shadcn.com), [FastAPI](https://fastapi.tiangolo.com),
[LangGraph](https://github.com/langchain-ai/langgraph), [LiteLLM](https://github.com/BerriAI/litellm),
[Playwright MCP](https://github.com/microsoft/playwright-mcp), [noVNC](https://novnc.com) and
[mcp-playwright-novnc](https://github.com/xtr-dev/mcp-playwright-novnc).
