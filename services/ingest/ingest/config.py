from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_LEDGER_FILE = REPO_ROOT / "ledger" / "main.beancount"
DEFAULT_DB_FILE = REPO_ROOT / "data" / "app" / "app.db"
DEFAULT_BUDGET_CONFIG_CANDIDATES = (
    REPO_ROOT / "config" / "defaults" / "budget.json",
    REPO_ROOT / "planning" / "config" / "budget.json",
)


@dataclass(frozen=True)
class IngestConfig:
    ledger_file: Path
    budget_config_file: Path
    db_file: Path


def _coerce_path(value: str) -> Path:
    return Path(value).expanduser().resolve()


def _first_existing(paths: tuple[Path, ...]) -> Path | None:
    for path in paths:
        if path.exists():
            return path
    return None


def default_budget_config_file() -> Path:
    existing = _first_existing(DEFAULT_BUDGET_CONFIG_CANDIDATES)
    if existing:
        return existing
    return DEFAULT_BUDGET_CONFIG_CANDIDATES[0]


def resolve_ingest_config(
    *,
    ledger_override: Path | None = None,
    budget_config_override: Path | None = None,
    db_override: Path | None = None,
) -> IngestConfig:
    ledger_env = os.environ.get("BEANCOUNT_LEDGER_ENTRY", "").strip()
    budget_env = os.environ.get("BEANCOUNT_BUDGET_CONFIG", "").strip()
    db_env = os.environ.get("BEANCOUNT_APP_DB", "").strip()

    ledger_file = ledger_override or (_coerce_path(ledger_env) if ledger_env else DEFAULT_LEDGER_FILE)
    budget_config_file = (
        budget_config_override
        or (_coerce_path(budget_env) if budget_env else default_budget_config_file())
    )
    db_file = db_override or (_coerce_path(db_env) if db_env else DEFAULT_DB_FILE)

    return IngestConfig(
        ledger_file=ledger_file,
        budget_config_file=budget_config_file,
        db_file=db_file,
    )
