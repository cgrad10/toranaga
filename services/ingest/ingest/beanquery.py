from __future__ import annotations

import csv
import subprocess
from io import StringIO
from pathlib import Path


def run_query(ledger_file: Path, query: str) -> list[list[str]]:
    proc = subprocess.run(
        ["bean-query", "-f", "csv", str(ledger_file), query],
        check=False,
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or "bean-query failed")
    return list(csv.reader(StringIO(proc.stdout)))


def parse_rows(rows: list[list[str]]) -> list[list[str]]:
    if len(rows) <= 1:
        return []
    return [[cell.strip() for cell in row] for row in rows[1:] if row]
