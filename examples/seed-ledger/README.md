Sample Beancount seed data for local development.

Entry file:
- `examples/seed-ledger/main.beancount`

Use with ingest:

```bash
BEANCOUNT_LEDGER_ENTRY=$(pwd)/examples/seed-ledger/main.beancount \
BEANCOUNT_BUDGET_CONFIG=$(pwd)/config/defaults/budget.json \
python -m ingest.cli refresh
```
