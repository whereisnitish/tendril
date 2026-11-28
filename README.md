<div align="center">

<img src="public/tendril.svg" alt="Tendril logo" width="88" height="88" />

<h1>Tendril</h1>

<p><b>Open-source AI agents that use a real browser.</b><br/>
Tell them what to do in chat. Watch them work live. Take over whenever you want.</p>

<a href="#-quickstart"><img src="https://img.shields.io/badge/Quickstart-8b5cf6?style=for-the-badge&logo=docker&logoColor=white" alt="Quickstart" /></a>
<a href="#-how-it-works"><img src="https://img.shields.io/badge/How_it_works-1f2937?style=for-the-badge&logo=readthedocs&logoColor=white" alt="How it works" /></a>
<a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/Contribute-1f2937?style=for-the-badge&logo=github&logoColor=white" alt="Contribute" /></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-1f2937?style=for-the-badge" alt="License: Apache-2.0" /></a>
<a href="https://github.com/whereisnitish/tendril/stargazers"><img src="https://img.shields.io/github/stars/whereisnitish/tendril?style=for-the-badge&logo=github&color=8b5cf6" alt="GitHub stars" /></a>

</div>

<br/>

Tendril gives your AI agents their own browser. Create an agent, plug in your own LLM key (OpenAI,
Anthropic, Gemini, OpenRouter or a local Ollama model), and ask for something in plain English. The agent
opens a real Chromium, clicks, types and reads its way through the site, and streams every step next to
the chat while you watch.

```
you   ─▶ "Collect every book price on books.toscrape.com as a table"
agent    ● opens books.toscrape.com            (you watch it live)
         ● reads the list, page by page
         ● stops and asks before anything sensitive
         ✓ hands back a table, CSV or JSON
```

**Self-hosted, bring-your-own-key, and you stay in control.**

<br/>

# Watch it work, live.

Every run gets a fresh, isolated browser that's streamed into the page, so you see each step as it
happens. Pause it, stop it, or click **Take control** to drive the browser yourself, then hand it back.

<p align="center">
  <img src="docs/images/hero.png" alt="Tendril: a chat request on the left, the agent's live browser on the right, and the resulting table of book prices" width="760" />
</p>

<br/>

# 🚀 Quickstart

You need [Docker](https://docs.docker.com/get-docker/) with Compose v2 (Docker Desktop on Windows and
macOS) and about 4 GB of free RAM.

## Path 1: Run everything with Docker (recommended)

```bash
git clone https://github.com/whereisnitish/tendril.git
cd tendril
bash setup.sh          # Windows (PowerShell): .\setup.ps1
```

The script generates your secrets, then builds and starts the whole stack. The first build takes a few
minutes. Then:

1. Open **http://localhost:3000** and create an account.
2. Go to **Chat → Create an agent**, then pick a provider, a model and your API key.
   No key yet? [Google AI Studio](https://aistudio.google.com) has a free tier; try `gemini-2.5-flash`.
3. Ask for something. The agent's browser opens beside the chat.

```bash
cd infrastructure
docker compose ps              # what's running
docker compose logs -f worker  # follow agent runs
docker compose down            # stop (your data stays in Docker volumes)
```

## Path 2: Hack on it (hot reload)

Run the backend in Docker and the web app with `npm run dev`. The full setup, including running the API
outside Docker and the tests, is in **[CONTRIBUTING.md](CONTRIBUTING.md)**.

```bash
bash setup.sh --no-start && (cd infrastructure && docker compose up -d --build)
cp .env.example .env.local && npm install && npm run dev -- -p 3100
```

<details>
<summary><b>Manual setup without the script</b></summary>

```bash
cd infrastructure
cp .env.example .env
docker compose run --rm --no-deps api python scripts/generate_key.py   # paste both lines into .env
# set POSTGRES_PASSWORD in .env too
docker compose up -d --build
```

</details>

<br/>

# 💬 What can you ask it?

Practice sites built for automation are the best place to start:

| Ask | What you'll see |
| --- | --- |
| `Open https://example.com and tell me the page heading` | The basic loop, in a few seconds |
| `Collect the quotes and authors from the first 2 pages of https://quotes.toscrape.com as a table` | Paging and structured output |
| `Go to https://books.toscrape.com and list the 10 cheapest books`, then `now only the ones under £20` | Follow-ups that build on the last answer |
| `Fill in the pizza order at https://httpbin.org/forms/post and submit it` | **Approve / Reject** before the form is sent |
| `Log in to https://quotes.toscrape.com/login. Ask me for the username and password` | The agent asking you mid-run |

You can also save tasks with inputs, schedule a run for later, chain agents into **workflows**, and open any
run in **Execution History** for its steps, screenshots, logs, token usage and cost.

<br/>

# ✨ Features

- **Chat-first.** Describe the task, ask follow-ups, get text, tables (CSV) or JSON back.
- **Live browser view.** The agent's real browser streams beside the chat (noVNC). Pause, resume, stop,
  or take control at any moment.
- **One browser per chat.** The browser stays open between messages, so "open instagram.com" then "open my
  messages" continues on the same page and sign-in. Take control between messages (e.g. to log in yourself). It
  closes after 10 minutes idle or when you leave the page.
- **Human in the loop.** Purchases, submissions, deletions and CAPTCHAs wait for your approval. Agents can
  ask you questions instead of guessing.
- **Bring your own key.** OpenAI, Anthropic, Gemini, OpenRouter or Ollama. Keys are encrypted at rest,
  tested before saving and never shown again. There's no shared platform key.
- **Isolated by default.** One locked-down container per run, no direct internet (a filtering egress proxy
  blocks private and cloud-metadata addresses), and web content is treated as untrusted input.
- **Built for teams.** Workspaces, invitations, owner / admin / member roles and per-workspace limits.
- **Secure sign-in.** Two-factor authentication (authenticator apps + recovery codes) and single sign-on
  with Google, GitHub or any OpenID Connect provider (Okta, Microsoft Entra ID, Keycloak, Authentik…).
- **Email notifications.** Get an email when an agent needs your approval or a run fails, plus an
  optional weekly digest.
- **Yours to run.** Self-hosted with Docker Compose. Apache-2.0.

<br/>

# 🧠 How it works

```mermaid
flowchart LR
    U[You] -->|chat| W[Web app<br/>Next.js]
    U -->|events + live view| N[nginx]
    W --> N --> A[API<br/>FastAPI]
    A --> P[(Postgres)]
    A --> R[(Redis)]
    R --> K[Workers<br/>Celery + LangGraph]
    K -->|your key| L[LLM provider]
    K -->|MCP| B[Browser container<br/>Playwright + noVNC]
    B --> E[Egress proxy] --> I((Internet))
    N -->|single-use token| V[Live-view proxy] --> B
```

1. Your message becomes a run. The **API** queues it; nothing heavy happens in the request.
2. A **worker** runs a LangGraph loop: the model looks at the page, picks a browser tool, and the worker
   executes it through **Playwright MCP** in a fresh container for that run.
3. Each step is streamed over WebSockets to your chat. The browser's screen is streamed through an
   authenticated live-view proxy.
4. Sensitive actions pause the loop until you approve. When the run ends, the container is destroyed.

Deeper dives: [backend architecture](backend/BACKEND_ARCHITECTURE.md) ·
[API reference](backend/API_CONTRACT.md) · [frontend guide](docs/FRONTEND.md)

<details>
<summary><b>Repository layout</b></summary>

```
src/              Next.js web app (TypeScript)
backend/          FastAPI API, Celery workers, LangGraph orchestration, Alembic migrations, tests
infrastructure/   Docker Compose stack, nginx, browser image, egress proxy, live-view proxy
docs/             Guides and images
setup.sh/.ps1     One-step local setup
```

</details>

<details>
<summary><b>Configuration</b></summary>

All settings live in `infrastructure/.env`; [`.env.example`](infrastructure/.env.example) explains each one.

| Setting | Default | Purpose |
| --- | --- | --- |
| `WEB_PORT` / `HTTP_PORT` | `3000` / `8080` | Published ports for the web app and the API |
| `PUBLIC_APP_URL`, `CORS_ORIGINS` | `http://localhost:3000` | Where the web app is served |
| `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_WS_URL`, `LIVE_VIEW_PUBLIC_BASE` | `localhost:8080` URLs | API URLs as seen from users' browsers (rebuild `web` after changing) |
| `WORKER_CONCURRENCY` | `4` | Simultaneous runs per worker (about 2 GB of RAM each) |
| `MAIL_BACKEND`, `SMTP_*` | `console` | Email for password resets, invitations and notifications |
| `GOOGLE_CLIENT_*`, `GITHUB_CLIENT_*`, `OIDC_*` | off | Single sign-on providers (each appears once configured) |
| `STORAGE_BACKEND` | `local` | `minio` for S3-compatible storage of screenshots and files |

To serve Tendril on a real domain, put it behind HTTPS, update the URLs above and set `COOKIE_SECURE=true`.
See the [production notes](backend/README.md#production-deployment-notes).

</details>

<br/>

# ❓ FAQ

<details>
<summary><b>Which model should I use?</b></summary>

Any model with good tool calling. Larger models (GPT-4.1, Claude Sonnet, Gemini 2.5 Pro) are the most
reliable on long, multi-page tasks. Smaller ones (`gpt-4.1-mini`, `claude-haiku-4-5`, `gemini-2.5-flash`)
are cheaper and fine for simple lookups. Small local models through Ollama work, but often struggle with
multi-step browsing.
</details>

<details>
<summary><b>What does it cost?</b></summary>

Tendril is free. You pay your LLM provider for the tokens your agents use, and each run shows its token
count and estimated cost. A simple task is usually a few cents or less on a small model.
</details>

<details>
<summary><b>Is my API key safe?</b></summary>

Keys are encrypted at rest (Fernet, with key rotation), never returned by the API, masked everywhere,
and redacted from logs. They're only decrypted on your server, at the moment a call to your provider is made.
</details>

<details>
<summary><b>Can it get past CAPTCHAs or bot checks?</b></summary>

No, on purpose. When a site shows a CAPTCHA or "verify you're human", the agent pauses and asks you to take
control. Large sites (Google, Amazon, …) often block automated browsers; practice sites and most normal
sites work fine.
</details>

<details>
<summary><b>Can the agent do things I didn't intend?</b></summary>

Purchases, form submissions, deletions, messages and account changes need your approval by default. You
also choose each agent's tools, can limit which domains agents may visit (**Settings → Security**), and can
stop any run instantly. Text from web pages is treated as data, never as instructions to the agent.
</details>

<details>
<summary><b>Can my team sign in with Google, GitHub or our company SSO?</b></summary>

Yes. Create an OAuth app with the provider, register `{PUBLIC_APP_URL}/api/auth/sso/<google|github|oidc>/callback`
as the redirect URL, and set its client id and secret in `infrastructure/.env` (`GOOGLE_*`, `GITHUB_*`, or
`OIDC_ISSUER` + `OIDC_*` for Okta, Microsoft Entra ID, Keycloak, Authentik and others). The button appears on
the sign-in page. Accounts are matched by verified email; set `SSO_ALLOW_SIGNUP=false` to allow only existing
users. Two-factor authentication, if someone turned it on, is still asked for after SSO.
</details>

<details>
<summary><b>How do I get the notification emails?</b></summary>

Set `MAIL_BACKEND=smtp` and your `SMTP_*` settings in `infrastructure/.env`. To try it locally, run
`docker compose --profile mail up -d` with `SMTP_HOST=mailpit SMTP_PORT=1025 SMTP_SECURITY=none` and open
the test inbox at http://localhost:8025. Workspaces choose what's sent under **Settings → Notifications**, and
each person can turn emails off for themselves.
</details>

<details>
<summary><b>Does it run on Windows / macOS?</b></summary>

Yes, anywhere Docker Desktop runs Linux containers. Use `setup.ps1` on Windows and `setup.sh` on macOS and
Linux.
</details>

<br/>

# 🧭 Project status

Tendril is young (v0.1). It works end to end, but expect rough edges and breaking changes. Not built yet:
recurring schedules, billing, SAML single sign-on and Slack/webhook notifications. The monthly token budget
is shown but not enforced. For untrusted multi-tenant use, run the browsers on a separate Docker
host (see the production notes).

Ideas and bug reports are very welcome. [Open an issue](https://github.com/whereisnitish/tendril/issues).

# 🤝 Contributing

Contributions of every size are welcome: fixes, docs, tests, features. Start with
**[CONTRIBUTING.md](CONTRIBUTING.md)**, follow the [Code of Conduct](CODE_OF_CONDUCT.md), and report security
issues privately as described in [SECURITY.md](SECURITY.md).

# ⚖️ Responsible use

Tendril drives a real browser with your accounts. Respect websites' terms of service and `robots.txt`, and
don't use it for spam, credential stuffing or scraping personal data.

# 📄 License

[Apache License 2.0](LICENSE). Built on [Next.js](https://nextjs.org), [shadcn/ui](https://ui.shadcn.com),
[FastAPI](https://fastapi.tiangolo.com), [LangGraph](https://github.com/langchain-ai/langgraph),
[LiteLLM](https://github.com/BerriAI/litellm), [Playwright MCP](https://github.com/microsoft/playwright-mcp),
[noVNC](https://novnc.com) and [mcp-playwright-novnc](https://github.com/xtr-dev/mcp-playwright-novnc).

<br/>

<div align="center">

**If Tendril is useful to you, a ⭐ helps other people find it.**

<a href="https://github.com/whereisnitish/tendril/stargazers"><img src="https://img.shields.io/github/stars/whereisnitish/tendril?style=social" alt="Star Tendril on GitHub" /></a>
&emsp;
<a href="https://github.com/whereisnitish"><img src="https://img.shields.io/github/followers/whereisnitish?style=social&label=Follow" alt="Follow on GitHub" /></a>

<sub>Made with 🌱 in the open.</sub>

</div>
