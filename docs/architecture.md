# Beancount Companion Architecture

## Locked choices

1. UI platform: React Native with Expo + React Native Web.
2. Backend: local FastAPI service.
3. Data computation: precomputed snapshots/caches.
4. Storage: local SQLite database.
5. Ingestion trigger: file watcher + incremental refresh.
6. Runtime model: always-on local API process.
7. Forecasting: baseline seasonal/trend model now, pluggable ML later.
8. Privacy: local-only by default, optional cloud mode later with explicit opt-in.
9. Chart rendering: shared chart primitives using `react-native-svg` with cross-platform adapters.
10. Background jobs: APScheduler in API for optional periodic refresh.
11. Ledger source binding: env-configurable (`BEANCOUNT_LEDGER_ENTRY`) instead of hardcoded repo paths.
12. Seed lifecycle: explicit seed records (`/v1/seeds`) to support local-path and uploaded-bundle source modes.

## Repo layout

- `apps/mobile`: Expo app for iOS/Android.
- `apps/web`: Expo web entry point.
- `packages/domain`: shared types and budgeting/forecast interfaces.
- `packages/ui`: shared cross-platform UI components.
- `services/ingest`: ledger ingest + snapshot generation to SQLite.
- `services/api`: local FastAPI server backed by SQLite snapshots.
- `data/app/app.db`: generated local analytics store.
- `config/defaults`: generic budget/forecast defaults for app-first setup.
- `examples/seed-ledger`: minimal development ledger sample.

## Data flow

1. Resolve source config from env (`BEANCOUNT_LEDGER_ENTRY`, `BEANCOUNT_BUDGET_CONFIG`, `BEANCOUNT_APP_DB`).
2. Watch ledger `*.beancount` files and budget config file.
3. On change, run ingest pipeline:
   - query Beancount via `bean-query`
   - remove matched reimbursement pairs linked with `^pair-...` from projection inputs
   - compute net worth and spending snapshots
   - compute budget seeds and baseline forecasts
   - upsert into SQLite
4. API serves chart-ready series from SQLite with low latency.
5. Web and mobile read same API contract.
6. Seed API (`/v1/seeds`) tracks ingest source identity/status and can trigger refresh per seed.

## ML expansion path

- Keep `forecast_model_version` and feature columns in SQLite.
- Add model adapters without changing API schema.
- In cloud mode later, never upload raw transactions by default.
