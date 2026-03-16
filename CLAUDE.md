# Beancount Companion App

Personal finance dashboard that reads a [Beancount](https://beancount.github.io/) plain-text ledger and exposes data via a REST API, web app, and mobile app.

## Repo structure

```
services/
  api/      # FastAPI server (Python 3.11+), reads from SQLite
  ingest/   # Ingest CLI (Python 3.11+), parses Beancount → SQLite
apps/
  web/      # Expo web app
  mobile/   # Expo mobile app (React Native)
packages/
  domain/       # Shared TypeScript types/domain models
  ui/           # Shared UI components (charts, dashboard, controls)
  api-client/   # Shared TypeScript API client
data/app/app.db # SQLite database (gitignored)
config/defaults/ # Default forecast.json and budget.json
```

## Setup

```bash
npm run setup   # bootstraps Python venvs, node_modules, DB
```

Required env vars:
- `BEANCOUNT_LEDGER_ENTRY` — absolute path to the `.beancount` entry file
- `BEANCOUNT_BUDGET_CONFIG` — path to `budget.json` (default: `config/defaults/budget.json`)

Optional env vars:
- `BEANCOUNT_APP_DB` — SQLite DB path (default: `data/app/app.db`)
- `BEANCOUNT_FORECAST_CONFIG` — forecast config JSON (default: `config/defaults/forecast.json` or `planning/config/forecast.json`)
- `BEANCOUNT_PERIODIC_REFRESH` — `true` to enable background refresh
- `BEANCOUNT_PERIODIC_REFRESH_MINUTES` — refresh interval (default: 15)

## Running

```bash
npm run run:api     # FastAPI on :8000
npm run run:web     # Expo web
npm run run:mobile  # Expo mobile
```

## Testing

```bash
npm run test            # api + ingest unit tests
npm run test:ci         # typecheck + unit tests
npm run test:api        # API tests only
npm run test:ingest     # ingest tests only
npm run setup:e2e && npm run test:e2e   # end-to-end BDD suite
npm run test:full:report                # full suite + CI report artifacts
```

### Python test conventions (api + ingest)
- Framework: `pytest` with `httpx` + `fastapi.testclient.TestClient`
- Config: `pyproject.toml` in each service (`--maxfail=1`, `--strict-markers`)
- Coverage thresholds: 70% for `api`, 75% for `ingest`
- Use `monkeypatch` + `tmp_path` fixtures for isolation; do not touch real DB or env in tests
- Run from repo root via the npm scripts, not directly with `pytest` (scripts activate the right venv)

### TypeScript conventions
- Monorepo managed with npm workspaces
- Shared types live in `packages/domain`; shared API calls in `packages/api-client`
- Shared UI components in `packages/ui` — React Native primitives only (no web-only APIs)
- Run `npm run typecheck` to validate all packages

## Key services

### `services/api` (FastAPI)
- Entry: `app/main.py`
- Settings resolved from env: `app/settings.py`
- All DB reads: `app/repository.py` — frozen dataclasses, raw `sqlite3`
- Forecast engine: `app/forecast_v2.py`
- API requires ingest schema to be present; returns `503 INGEST_SCHEMA_NOT_READY` with `missing_tables` if not
- Scheduler: APScheduler `BackgroundScheduler` started in lifespan if periodic refresh enabled

### `services/ingest` (Python CLI)
- Entry: `ingest/cli.py` — commands: `init-db`, `refresh`, `watch`
- Pipeline: `ingest/pipeline.py` — runs `bean-query`, parses rows, writes SQLite
- Schema: `ingest/schema.py` — `ensure_schema()` called on init-db and refresh
- Config: `ingest/config.py` — resolves ledger path, budget config, DB path
- Reimbursement pairs: transactions with Beancount links prefixed `pair-` are excluded from spending projections

### `packages/api-client`
- Single `createApiClient(baseUrl)` factory returns typed methods
- Throws `ApiClientError` on non-2xx responses

### `packages/ui`
- Dashboard screens: `OverviewScreen`, `ExpensesScreen`, `IncomeScreen`, `SavingsScreen`, `ReviewScreen`
- Charts: `LineSeries`, `MultiLineSeries`, `BarSeries`, `PieSeries`
- Use React Native primitives only; no platform-specific imports

## Data flow

```
Beancount ledger → ingest CLI → SQLite (data/app/app.db) → FastAPI → api-client → Web/Mobile
```

## Important notes

- Currency is CAD throughout (column names like `amount_cad`, `net_worth_cad`)
- The SQLite DB is the only persistence layer; there is no ORM
- `bean-query` must be on PATH for ingest to work (comes with `beancount` pip package)
- E2E tests use a separate config in `config/testing/`
- CI artifacts written to `reports/`

## Workflow Rules & Guardrails

### Implementation Completion Protocol
- NEVER consider any coding/implementation task COMPLETE until:
  1. All changes are written and diff'd.
  2. Tests (if applicable) pass or are updated.
  3. The code-reviewer sub-agent has been invoked and its feedback addressed.
- After writing or modifying code: ALWAYS proactively delegate to the code-reviewer sub-agent (or critic sub-agent) for a full review.
- Phrase: "Now, before finalizing, use the code-reviewer sub-agent to review these changes."
- If the reviewer finds issues: fix them autonomously, then re-review until clean.
- Only respond "Task complete" or propose a commit/PR after the reviewer approves or all issues are resolved.
- For multi-file or complex changes: summarize what changed first, then delegate review.
