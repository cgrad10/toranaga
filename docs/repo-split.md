# Repo Split Guide

This project supports splitting into two repositories:

1. `beancount-ledger` (private)
2. `financial-app` (generic app)

## Modes

- `filter-repo`:
  - preserves source history
  - requires source path to be a git worktree and requires `git-filter-repo`
- `snapshot`:
  - copies current files only (no history from source)
  - works even when source path is not a git repository

If you run `--mode filter-repo` on a non-git source directory, the script automatically falls back to `snapshot`.

## Run the split

From the mixed directory root:

```bash
./scripts/split_repos.sh \
  --mode snapshot \
  --ledger-target ../personal-beancount-ledger \
  --app-target ../toranaga
```

Notes:
- target repos must already exist and be clean git worktrees
- the script replaces target working-tree contents (keeps each target `.git`)
- it creates local commits only; it does not push remotes

## Ledger repo contents

- `ledger/**`
- `data/bank/**`
- `data/market/**`
- ledger import/report scripts

## App repo contents

- `apps/**`
- `packages/**`
- `services/**`
- `docs/**`
- `config/defaults/**`
- `examples/seed-ledger/**`
- app bootstrap/run/test scripts

## Local dev after split

In `financial-app`, point to an external ledger repo:

```bash
export BEANCOUNT_LEDGER_ENTRY=/abs/path/beancount-ledger/ledger/main.beancount
export BEANCOUNT_BUDGET_CONFIG=/abs/path/financial-app/config/defaults/budget.json
```

Then run setup/start as normal.
