# Ingest Service

Refreshes local analytics snapshots from Beancount into SQLite.

Recommended onboarding flow from repo root:

```bash
npm run setup
```

## Prerequisites

- Python 3.11+
- `bean-query` available on `PATH` (install via `pip install beancount`)

Verify:

```bash
bean-query --version
```

## Commands

```bash
python -m ingest.cli init-db
python -m ingest.cli refresh
python -m ingest.cli watch --interval-seconds 3
```

Optional explicit paths:

```bash
python -m ingest.cli refresh \
  --ledger /abs/path/to/main.beancount \
  --budget-config /abs/path/to/budget.json \
  --db /abs/path/to/app.db
```

Equivalent env vars:

- `BEANCOUNT_LEDGER_ENTRY`
- `BEANCOUNT_BUDGET_CONFIG`
- `BEANCOUNT_APP_DB`

## Tests

```bash
pip install -e ".[dev]"
python -m pytest -q tests
```

## Pairing Reimbursed Transactions

To exclude reimbursed spend from budgeting/forecasting, add the same Beancount link
to both sides using a `pair-` prefix.

Example:

```beancount
2025-11-01 * "THE TREADMILL FACTORY CALGARY" "Purchase" ^pair-hsa-treadmill
  Expenses:Medical:Equipment   3990 CAD
  Assets:Checking

2025-11-15 * "Employer HSA" "Reimbursement" ^pair-hsa-treadmill
  Assets:Checking              3990 CAD
  Income:Reimbursements:HSA
```

Behavior:
- A pair is excluded only when both an expense and an income posting exist with the same `pair-...` link and they net to zero (within 1 cent).
- Excluded pairs are removed from `spending_monthly` and `spending_postings`, so budgets and spending forecasts are also adjusted.
