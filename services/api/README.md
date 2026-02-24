# API Service

Serves local analytics data from SQLite for both web and mobile clients.

Recommended onboarding/run flow:

```bash
cd ../..
npm run setup
npm run run:api
```

## Run

```bash
uvicorn app.main:app --reload --port 8000
```

Useful env vars:

- `BEANCOUNT_APP_DB` (SQLite path)
- `BEANCOUNT_FORECAST_CONFIG` (forecast defaults JSON)
- `BEANCOUNT_REFRESH_CMD` (defaults to `python -m ingest.cli refresh`)
- `BEANCOUNT_REFRESH_WORKDIR` (working directory for refresh command)
- `BEANCOUNT_INGEST_ROOT` (added to `PYTHONPATH` for refresh subprocess)

Seed endpoints:

- `GET /v1/seeds`
- `POST /v1/seeds`
- `GET /v1/seeds/{seed_id}`
- `POST /v1/seeds/{seed_id}/refresh`

## Tests

```bash
pip install -e ".[dev]"
python -m pytest -q tests
```
