# Contributing to Tendril

Thanks for helping! Bug reports, fixes, docs, tests and features are all welcome. This guide covers
setting up a development environment and what we look for in a pull request.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md). Security problems go through
[SECURITY.md](SECURITY.md), not public issues.

## Before you start

- **Small fixes** (typos, clear bugs): just open a pull request.
- **Bigger changes** (new features, new dependencies, schema or API changes): open an issue first so we
  can agree on the approach before you spend time on it.

## Development setup

Requirements: Docker with Compose v2, Node.js 22+, Python 3.13.

The easiest setup runs the whole backend in Docker and the web app on your machine with hot reload:

```bash
bash setup.sh --no-start            # Windows: .\setup.ps1 -NoStart   (creates infrastructure/.env)
cd infrastructure
docker compose up -d --build        # API on :8080 (the "web" container also serves the app on :3000)
cd ..
cp .env.example .env.local          # points the dev web app at the API on :8080
npm install
npm run dev -- -p 3100              # http://localhost:3100
```

Add `http://localhost:3100` to `CORS_ORIGINS` and set `PUBLIC_APP_URL=http://localhost:3100` in
`infrastructure/.env`, then run `docker compose up -d` again to apply it. If you'd rather use port 3000,
stop the `web` container first (`docker compose stop web`).

### Backend outside Docker (for API work)

Agent runs need the worker on the browser network, so keep using Compose for the worker. To work on the
API with auto-reload:

```bash
cd backend
python3.13 -m venv .venv
source .venv/bin/activate                # Windows: .venv\Scripts\activate
pip install -r requirements.txt

# Throwaway Postgres and Redis for development and tests
docker run -d --name tendril-dev-pg -e POSTGRES_USER=tendril -e POSTGRES_PASSWORD=tendril \
  -e POSTGRES_DB=tendril -p 127.0.0.1:55432:5432 postgres:17-alpine
docker run -d --name tendril-dev-redis -p 127.0.0.1:56379:6379 redis:7.4-alpine
```

Create `backend/.env`:

```
ENVIRONMENT=development
DATABASE_URL=postgresql+asyncpg://tendril:tendril@127.0.0.1:55432/tendril
REDIS_URL=redis://127.0.0.1:56379/0
CREDENTIAL_ENCRYPTION_KEYS=<output of: python scripts/generate_key.py>
```

```bash
alembic upgrade head
uvicorn app.main:app --reload
```

## Checks

Run these before opening a pull request. CI runs them too.

```bash
# Web app
npm run lint
npm run build

# Backend (uses the dev Postgres/Redis above; creates and migrates a tendril_test database)
cd backend
ruff check app tests
python -m pytest -q
```

Tests never call paid APIs: a scripted fake LLM is installed for every test. Real-browser and real-LLM
tests are opt-in; see [backend/README.md](backend/README.md#tests).

## Guidelines

- **Database changes** go through an Alembic migration (`alembic revision --autogenerate -m "..."`, then
  review it). Never use `create_all()`.
- **Workspace isolation**: every query is scoped by `workspace_id`, and IDs from another workspace return
  404. Add a test when you add an endpoint.
- **Secrets**: never log, return or commit API keys or tokens. Stored credentials are write-only.
- **Untrusted content**: anything from a web page is data, never instructions. Keep it wrapped as such
  when it goes into prompts.
- **No browser work in API requests**: anything that touches a browser runs in a worker.
- **Honest UI**: show only real data. If something isn't implemented, leave it out or say so; don't fake it.
- **Frontend**: this repository uses Next.js 16, which differs from older versions. Check
  `node_modules/next/dist/docs/` before relying on a Next.js API (see `AGENTS.md`).
- Keep pull requests focused, and add or update tests for behaviour changes. If behaviour or setup
  changes, update the docs in the same pull request.

## Commit messages and pull requests

- Write the subject in the imperative, under about 72 characters ("Add CSV export to task output").
- In the pull request, say what changed, why, and how you tested it. Add screenshots for UI changes.
- By submitting a contribution you agree that it is licensed under the project's
  [Apache-2.0 license](LICENSE).

## Where things are

| Area | Location |
| --- | --- |
| Web app pages and components | `src/app`, `src/components` (see [docs/FRONTEND.md](docs/FRONTEND.md)) |
| API endpoints, services, models | `backend/app/api`, `backend/app/services`, `backend/app/db` |
| Agent loop (LangGraph) | `backend/app/orchestration` |
| Browser runtime (Playwright MCP, Docker) | `backend/app/browser`, `infrastructure/browser` |
| Migrations | `backend/migrations` |
| Docker Compose, nginx, proxies | `infrastructure/` |
