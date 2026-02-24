from __future__ import annotations

import argparse
import shutil
import sqlite3
import time
from pathlib import Path

from .config import IngestConfig, resolve_ingest_config
from .pipeline import refresh
from .schema import ensure_schema


def _tracked_files(config: IngestConfig) -> list[Path]:
    files: list[Path] = []
    if config.ledger_file.parent.exists():
        files.extend(config.ledger_file.parent.rglob("*.beancount"))
    if config.budget_config_file.is_file():
        files.append(config.budget_config_file)
    return sorted(set(path.resolve() for path in files if path.is_file()))


def _fingerprint(files: list[Path]) -> dict[str, int]:
    out: dict[str, int] = {}
    for path in files:
        stat = path.stat()
        out[str(path)] = stat.st_mtime_ns
    return out


def run_init_db(db_file: Path) -> None:
    db_file.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_file)
    try:
        ensure_schema(conn)
    finally:
        conn.close()


def run_watch(config: IngestConfig, interval_seconds: float) -> None:
    last_fp: dict[str, int] = {}
    print(f"watching ledger files for changes ({config.ledger_file.parent})...")
    while True:
        files = _tracked_files(config)
        fp = _fingerprint(files)
        if fp != last_fp:
            refresh(
                ledger_file=config.ledger_file,
                budget_config_file=config.budget_config_file,
                db_file=config.db_file,
            )
            print(f"refresh complete ({len(files)} files tracked)")
            last_fp = fp
        time.sleep(interval_seconds)


def _require_dependency(command_name: str) -> None:
    if shutil.which(command_name):
        return
    raise RuntimeError(
        f"Missing required dependency '{command_name}'. "
        "Install Beancount tools and ensure it is available on PATH."
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Beancount companion ingest pipeline")
    parser.add_argument("command", choices=["init-db", "refresh", "watch"])
    parser.add_argument("--interval-seconds", type=float, default=3.0)
    parser.add_argument("--ledger", default=None, help="Path to Beancount entry file")
    parser.add_argument("--budget-config", default=None, help="Path to budget config JSON")
    parser.add_argument("--db", default=None, help="Path to SQLite app DB")
    args = parser.parse_args()

    config = resolve_ingest_config(
        ledger_override=Path(args.ledger).expanduser().resolve() if args.ledger else None,
        budget_config_override=Path(args.budget_config).expanduser().resolve() if args.budget_config else None,
        db_override=Path(args.db).expanduser().resolve() if args.db else None,
    )

    try:
        if args.command == "init-db":
            run_init_db(config.db_file)
            print(f"initialized: {config.db_file}")
            return 0
        if args.command == "refresh":
            _require_dependency("bean-query")
            if not config.ledger_file.exists():
                raise RuntimeError(f"Ledger file not found: {config.ledger_file}")
            if not config.budget_config_file.exists():
                raise RuntimeError(f"Budget config file not found: {config.budget_config_file}")
            refresh(
                ledger_file=config.ledger_file,
                budget_config_file=config.budget_config_file,
                db_file=config.db_file,
            )
            print("refresh complete")
            return 0

        _require_dependency("bean-query")
        if not config.ledger_file.exists():
            raise RuntimeError(f"Ledger file not found: {config.ledger_file}")
        if not config.budget_config_file.exists():
            raise RuntimeError(f"Budget config file not found: {config.budget_config_file}")
        run_watch(config=config, interval_seconds=args.interval_seconds)
        return 0
    except RuntimeError as exc:
        print(f"error: {exc}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
