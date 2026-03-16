from __future__ import annotations

import os
import shlex
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_DB_PATH = REPO_ROOT / "data" / "app" / "app.db"
DEFAULT_FORECAST_CONFIG_CANDIDATES = (
    REPO_ROOT / "config" / "defaults" / "forecast.json",
    REPO_ROOT / "planning" / "config" / "forecast.json",
)
DEFAULT_REFRESH_CMD = [sys.executable, "-m", "ingest.cli", "refresh"]
DEFAULT_BUDGET_CONFIG_CANDIDATES = (
    REPO_ROOT / "config" / "defaults" / "budget.json",
    REPO_ROOT / "planning" / "config" / "budget.json",
)


def _first_existing(candidates: tuple[Path, ...]) -> Path | None:
    for candidate in candidates:
        if candidate.exists():
            return candidate
    return None


def db_path() -> Path:
    return Path(os.environ.get("BEANCOUNT_APP_DB", str(DEFAULT_DB_PATH))).expanduser()


def budget_config_path() -> Path | None:
    configured = os.environ.get("BEANCOUNT_BUDGET_CONFIG", "").strip()
    if configured:
        return Path(configured).expanduser()
    return _first_existing(DEFAULT_BUDGET_CONFIG_CANDIDATES)


def forecast_config_path() -> Path:
    configured = os.environ.get("BEANCOUNT_FORECAST_CONFIG")
    if configured:
        return Path(configured).expanduser()
    existing = _first_existing(DEFAULT_FORECAST_CONFIG_CANDIDATES)
    if existing:
        return existing
    return DEFAULT_FORECAST_CONFIG_CANDIDATES[0]


def refresh_command() -> list[str]:
    configured = os.environ.get("BEANCOUNT_REFRESH_CMD", "").strip()
    if not configured:
        return DEFAULT_REFRESH_CMD
    return shlex.split(configured)


def refresh_workdir() -> Path:
    configured = os.environ.get("BEANCOUNT_REFRESH_WORKDIR", "").strip()
    if configured:
        return Path(configured).expanduser()
    return REPO_ROOT


def ingest_root() -> Path | None:
    configured = os.environ.get("BEANCOUNT_INGEST_ROOT", "").strip()
    if configured:
        return Path(configured).expanduser()
    default = REPO_ROOT / "services" / "ingest"
    if default.exists():
        return default
    return None


def periodic_refresh_enabled() -> bool:
    value = os.environ.get("BEANCOUNT_PERIODIC_REFRESH", "false").strip().lower()
    return value in {"1", "true", "yes", "on"}


def periodic_refresh_minutes() -> int:
    raw = os.environ.get("BEANCOUNT_PERIODIC_REFRESH_MINUTES", "15")
    try:
        minutes = int(raw)
    except ValueError:
        return 15
    return max(1, minutes)
