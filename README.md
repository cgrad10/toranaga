# Beancount Companion App

This repository contains the generic financial app (web/mobile/API/ingest) that can be seeded from a Beancount ledger.

## Prerequisites

- Python 3.11+
- Node 20+
- macOS/Linux shell

## Quick start

1. Bootstrap everything from repo root:

```bash
npm run setup
```

2. Configure ledger source (external repo supported):

```bash
export BEANCOUNT_LEDGER_ENTRY=/abs/path/to/ledger/main.beancount
export BEANCOUNT_BUDGET_CONFIG=$(pwd)/config/defaults/budget.json
```

If `BEANCOUNT_LEDGER_ENTRY` is not set and `ledger/main.beancount` does not exist, setup still succeeds but initial ingest refresh is skipped.

3. Launch in three terminals (from repo root):

Terminal 1 (API):

```bash
npm run run:api
```

Terminal 2 (Web):

```bash
npm run run:web
```

Terminal 3 (Mobile):

```bash
npm run run:mobile
```

Optional API URL override for web/mobile:

```bash
API_BASE_URL=http://localhost:8000 npm run run:web
API_BASE_URL=http://localhost:8000 npm run run:mobile
```

## First-run sanity checks

1. API health:

```bash
curl http://localhost:8000/health
```

2. Seeds API:

```bash
curl http://localhost:8000/v1/seeds
```

3. Web app:
- Open the Expo web URL shown in terminal 2.

4. Mobile app:
- Use the QR code / simulator flow shown in terminal 3.

## Tests (repo root)

```bash
npm run test
```

CI-equivalent local gate:

```bash
npm run test:ci
```

Or per service:

```bash
npm run test:api
npm run test:ingest
```

E2E user-flow suite (BDD Gherkin):

```bash
npm run setup:e2e
npm run test:e2e
```

Scoped E2E runs:

```bash
npm run test:e2e:api
npm run test:e2e:web
```

CI report artifacts:
- `reports/ci-test-report.md`: executed user flows, coverage %, and missing coverage details.
- `reports/ci-test-report.json`: machine-readable version of the same report.

Run the full suite and generate the report locally in one command:

```bash
npm run test:full:report
```

## Troubleshooting

- `error: bean-query not available...`
  - Run: `cd services/ingest && source .venv/bin/activate && pip install -e ".[dev]"`.
- `Node 20+ required`
  - Upgrade Node, then re-run `npm run setup`.
- Missing venv / deps / node_modules
  - Re-run `npm run setup`.
- API returns `503` with code `INGEST_SCHEMA_NOT_READY`
  - Check: `curl http://localhost:8000/health` and confirm `schema_ready`.
  - Quick sample-ledger unblock:
    - `export BEANCOUNT_LEDGER_ENTRY=$(pwd)/examples/seed-ledger/main.beancount`
    - `export BEANCOUNT_BUDGET_CONFIG=$(pwd)/config/defaults/budget.json`
    - `cd services/ingest && .venv/bin/python -m ingest.cli init-db`
    - `cd services/ingest && .venv/bin/python -m ingest.cli refresh`
  - Custom-ledger unblock:
    - `export BEANCOUNT_LEDGER_ENTRY=/abs/path/to/ledger/main.beancount`
    - `export BEANCOUNT_BUDGET_CONFIG=$(pwd)/config/defaults/budget.json`
    - `cd services/ingest && .venv/bin/python -m ingest.cli init-db`
    - `cd services/ingest && .venv/bin/python -m ingest.cli refresh`
  - Re-check:
    - `curl http://localhost:8000/health`
    - `curl http://localhost:8000/net-worth`

## Current status

- Functional local ingest pipeline to SQLite.
- Functional FastAPI endpoints for net worth, spending, budgets, and baseline forecast.
- Seed-management API for ingest source lifecycle:
  - `POST /v1/seeds`
  - `GET /v1/seeds/{seed_id}`
  - `POST /v1/seeds/{seed_id}/refresh`
- Shared domain/ui package scaffolds and web/mobile app shells.
- Reimbursement pairing support via Beancount links (`^pair-...`) to exclude matched expense/income pairs from spending projections.

See `docs/architecture.md` for decisions and data flow.
See `docs/repo-split.md` for splitting this mixed tree into `beancount-ledger` and `financial-app` repos using either history-preserving (`filter-repo`) or snapshot mode.
