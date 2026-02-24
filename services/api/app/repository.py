from __future__ import annotations

import json
import re
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path


@dataclass(frozen=True)
class NetWorthPoint:
    as_of_date: str
    net_worth_cad: float


@dataclass(frozen=True)
class SpendingPoint:
    month: str
    category: str
    amount_cad: float


@dataclass(frozen=True)
class IncomePoint:
    month: str
    category: str
    amount_cad: float


@dataclass(frozen=True)
class SpendingDrilldownTransaction:
    posting_date: str
    payee: str
    narration: str
    amount_cad: float


@dataclass(frozen=True)
class SpendingDrilldownCategory:
    category: str
    amount_cad: float
    top_transactions: list[SpendingDrilldownTransaction]
    transactions: list[SpendingDrilldownTransaction]


@dataclass(frozen=True)
class IncomeDrilldownTransaction:
    posting_date: str
    payee: str
    narration: str
    amount_cad: float


@dataclass(frozen=True)
class IncomeDrilldownCategory:
    category: str
    amount_cad: float
    top_transactions: list[IncomeDrilldownTransaction]
    transactions: list[IncomeDrilldownTransaction]


@dataclass(frozen=True)
class BudgetPoint:
    month: str
    category: str
    suggested_cad: float
    source_window_months: int
    generated_at: str


@dataclass(frozen=True)
class ForecastPoint:
    month: str
    predicted_expenses_cad: float
    lower_cad: float
    upper_cad: float
    model_version: str
    generated_at: str


@dataclass(frozen=True)
class MonthlyCashflowPoint:
    month: str
    income_cad: float
    expenses_cad: float
    net_savings_cad: float
    savings_rate: float | None


@dataclass(frozen=True)
class ForecastV2Scenario:
    scenario_key: str
    income_multiplier: float
    expense_multiplier: float
    investing_multiplier: float
    updated_at: str


@dataclass(frozen=True)
class ForecastV2Event:
    id: int
    month: str
    event_type: str
    amount_cad: float
    label: str
    is_enabled: bool
    updated_at: str


@dataclass(frozen=True)
class ForecastV2Settings:
    base_currency: str
    default_horizon_months: int
    starting_cash_mode: str
    starting_cash_fixed_cad: float
    starting_cash_account_regex: str
    income_growth_annual_pct: float
    expense_growth_annual_pct: float
    monthly_investing_cad: float
    calibration_lookback_months: int
    calibration_min_activity_cad: float
    updated_at: str
    scenarios: list[ForecastV2Scenario]
    events: list[ForecastV2Event]


@dataclass(frozen=True)
class ForecastHistoryPoint:
    month: str
    income_cad: float
    expenses_cad: float


@dataclass(frozen=True)
class LedgerSeed:
    seed_id: str
    source_type: str
    source_ref: str | None
    entry_file: str
    base_currency: str
    status: str
    last_error: str | None
    created_at: str
    updated_at: str
    last_refresh_utc: str | None


DEFAULT_FORECAST_SCENARIOS: dict[str, tuple[float, float, float]] = {
    "base": (1.0, 1.0, 1.0),
    "conservative": (0.97, 1.06, 1.0),
    "optimistic": (1.03, 0.95, 1.0),
}


FORECAST_V2_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS forecast_settings (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  base_currency TEXT NOT NULL DEFAULT 'CAD',
  default_horizon_months INTEGER NOT NULL DEFAULT 12,
  starting_cash_mode TEXT NOT NULL CHECK(starting_cash_mode IN ('fixed', 'from_accounts')),
  starting_cash_fixed_cad REAL NOT NULL DEFAULT 0,
  starting_cash_account_regex TEXT NOT NULL,
  income_growth_annual_pct REAL NOT NULL,
  expense_growth_annual_pct REAL NOT NULL,
  monthly_investing_cad REAL NOT NULL DEFAULT 0,
  calibration_lookback_months INTEGER NOT NULL DEFAULT 12,
  calibration_min_activity_cad REAL NOT NULL DEFAULT 1000,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS forecast_scenarios (
  scenario_key TEXT PRIMARY KEY CHECK(scenario_key IN ('base', 'conservative', 'optimistic')),
  income_multiplier REAL NOT NULL,
  expense_multiplier REAL NOT NULL,
  investing_multiplier REAL NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS forecast_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  month TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK(event_type IN ('income', 'expense', 'investing')),
  amount_cad REAL NOT NULL,
  label TEXT NOT NULL,
  is_enabled INTEGER NOT NULL DEFAULT 1 CHECK(is_enabled IN (0, 1)),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS forecast_v2_run (
  generated_at TEXT PRIMARY KEY,
  scenario_key TEXT NOT NULL,
  months INTEGER NOT NULL,
  metrics_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_forecast_events_month_type ON forecast_events(month, event_type);
"""

SEED_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS ledger_seeds (
  seed_id TEXT PRIMARY KEY,
  source_type TEXT NOT NULL CHECK(source_type IN ('local_path', 'uploaded_bundle')),
  source_ref TEXT,
  entry_file TEXT NOT NULL,
  base_currency TEXT NOT NULL DEFAULT 'CAD',
  status TEXT NOT NULL CHECK(status IN ('pending', 'ready', 'active', 'error')),
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_refresh_utc TEXT
);

CREATE INDEX IF NOT EXISTS idx_ledger_seeds_status ON ledger_seeds(status);
CREATE INDEX IF NOT EXISTS idx_ledger_seeds_updated_at ON ledger_seeds(updated_at);
"""


def _connect(db_file: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(db_file)
    conn.row_factory = sqlite3.Row
    return conn


def _utc_now_iso() -> str:
    return datetime.now(UTC).isoformat()


def ensure_forecast_v2_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(FORECAST_V2_SCHEMA_SQL)
    _migrate_forecast_settings_columns(conn)


def ensure_seed_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(SEED_SCHEMA_SQL)


def _migrate_forecast_settings_columns(conn: sqlite3.Connection) -> None:
    rows = conn.execute("PRAGMA table_info(forecast_settings)").fetchall()
    columns = {str(row["name"]) for row in rows}
    if "calibration_lookback_months" not in columns:
        conn.execute(
            "ALTER TABLE forecast_settings "
            "ADD COLUMN calibration_lookback_months INTEGER NOT NULL DEFAULT 12"
        )
    if "calibration_min_activity_cad" not in columns:
        conn.execute(
            "ALTER TABLE forecast_settings "
            "ADD COLUMN calibration_min_activity_cad REAL NOT NULL DEFAULT 1000"
        )


def _coerce_float(value: object, default: float) -> float:
    if isinstance(value, (int, float)):
        return float(value)
    return default


def _coerce_int(value: object, default: int) -> int:
    if isinstance(value, bool):
        return default
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value)
    return default


def _coerce_bool(value: object, default: bool = True) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized in {"1", "true", "yes", "on"}:
            return True
        if normalized in {"0", "false", "no", "off"}:
            return False
    return default


def _normalize_month(month: str) -> str | None:
    if not re.fullmatch(r"\d{4}-\d{2}", month):
        return None
    year, mon = month.split("-")
    m = int(mon)
    if m < 1 or m > 12:
        return None
    return f"{int(year):04d}-{m:02d}"


def _default_forecast_settings() -> dict[str, object]:
    return {
        "base_currency": "CAD",
        "default_horizon_months": 12,
        "starting_cash_mode": "fixed",
        "starting_cash_fixed_cad": 0.0,
        "starting_cash_account_regex": r"^Assets:",
        "income_growth_annual_pct": 0.0,
        "expense_growth_annual_pct": 0.0,
        "monthly_investing_cad": 0.0,
        "calibration_lookback_months": 12,
        "calibration_min_activity_cad": 1000.0,
        "events": [],
    }


def _seed_settings_from_json(forecast_json_file: Path) -> dict[str, object]:
    settings = _default_forecast_settings()
    if not forecast_json_file.exists():
        return settings

    try:
        raw = json.loads(forecast_json_file.read_text())
    except (OSError, json.JSONDecodeError):
        return settings
    if not isinstance(raw, dict):
        return settings

    settings["default_horizon_months"] = max(1, min(24, _coerce_int(raw.get("months_ahead"), 12)))
    settings["starting_cash_fixed_cad"] = _coerce_float(raw.get("starting_cash_cad"), 0.0)
    regex = raw.get("starting_cash_accounts_regex")
    if isinstance(regex, str) and regex.strip():
        settings["starting_cash_account_regex"] = regex.strip()
        settings["starting_cash_mode"] = "from_accounts"
    settings["income_growth_annual_pct"] = _coerce_float(raw.get("annual_income_growth_pct"), 0.0)
    settings["expense_growth_annual_pct"] = _coerce_float(raw.get("annual_expense_growth_pct"), 0.0)
    settings["monthly_investing_cad"] = _coerce_float(raw.get("monthly_investing_cad"), 0.0)
    settings["calibration_lookback_months"] = max(1, min(24, _coerce_int(raw.get("calibration_lookback_months"), 12)))
    settings["calibration_min_activity_cad"] = max(
        0.0, _coerce_float(raw.get("calibration_min_activity_cad"), 1000.0)
    )

    events_raw: object = raw.get("events")
    if not isinstance(events_raw, list):
        events_raw = raw.get("one_time_events", [])
    events: list[dict[str, object]] = []
    if isinstance(events_raw, list):
        for index, event in enumerate(events_raw):
            if not isinstance(event, dict):
                continue
            month_raw = event.get("month")
            if isinstance(month_raw, str):
                month = _normalize_month(month_raw)
            elif isinstance(event.get("date"), str):
                month = _normalize_month(str(event["date"])[:7])
            else:
                month = None
            if not month:
                continue
            event_type = event.get("event_type")
            if not isinstance(event_type, str):
                event_type = event.get("type", "expense")
            if event_type not in {"income", "expense", "investing"}:
                continue
            amount = _coerce_float(event.get("amount_cad", event.get("amount", 0.0)), 0.0)
            label = event.get("label")
            if not isinstance(label, str) or not label.strip():
                label = f"Migrated Event {index + 1}"
            events.append(
                {
                    "month": month,
                    "event_type": event_type,
                    "amount_cad": amount,
                    "label": label.strip(),
                    "is_enabled": _coerce_bool(event.get("is_enabled"), True),
                }
            )
    settings["events"] = events
    return settings


def bootstrap_forecast_v2_settings(db_file: Path, forecast_json_file: Path) -> None:
    db_file.parent.mkdir(parents=True, exist_ok=True)
    conn = _connect(db_file)
    try:
        ensure_forecast_v2_schema(conn)
        ensure_seed_schema(conn)
        conn.execute(
            "CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL)"
        )
        existing = conn.execute("SELECT id FROM forecast_settings WHERE id = 1").fetchone()
        timestamp = _utc_now_iso()
        if not existing:
            seeded = _seed_settings_from_json(forecast_json_file)
            conn.execute(
                "INSERT INTO forecast_settings("
                "id, base_currency, default_horizon_months, starting_cash_mode, starting_cash_fixed_cad, "
                "starting_cash_account_regex, income_growth_annual_pct, expense_growth_annual_pct, "
                "monthly_investing_cad, calibration_lookback_months, calibration_min_activity_cad, updated_at"
                ") VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    str(seeded["base_currency"]),
                    int(seeded["default_horizon_months"]),
                    str(seeded["starting_cash_mode"]),
                    float(seeded["starting_cash_fixed_cad"]),
                    str(seeded["starting_cash_account_regex"]),
                    float(seeded["income_growth_annual_pct"]),
                    float(seeded["expense_growth_annual_pct"]),
                    float(seeded["monthly_investing_cad"]),
                    int(seeded["calibration_lookback_months"]),
                    float(seeded["calibration_min_activity_cad"]),
                    timestamp,
                ),
            )
            for key, factors in DEFAULT_FORECAST_SCENARIOS.items():
                conn.execute(
                    "INSERT INTO forecast_scenarios(scenario_key, income_multiplier, expense_multiplier, investing_multiplier, updated_at) "
                    "VALUES (?, ?, ?, ?, ?)",
                    (key, factors[0], factors[1], factors[2], timestamp),
                )
            for event in seeded["events"]:
                conn.execute(
                    "INSERT INTO forecast_events(month, event_type, amount_cad, label, is_enabled, updated_at) "
                    "VALUES (?, ?, ?, ?, ?, ?)",
                    (
                        str(event["month"]),
                        str(event["event_type"]),
                        float(event["amount_cad"]),
                        str(event["label"]),
                        1 if bool(event["is_enabled"]) else 0,
                        timestamp,
                    ),
                )
        else:
            for key, factors in DEFAULT_FORECAST_SCENARIOS.items():
                conn.execute(
                    "INSERT INTO forecast_scenarios(scenario_key, income_multiplier, expense_multiplier, investing_multiplier, updated_at) "
                    "VALUES (?, ?, ?, ?, ?) "
                    "ON CONFLICT(scenario_key) DO NOTHING",
                    (key, factors[0], factors[1], factors[2], timestamp),
                )

        conn.execute(
            "INSERT INTO metadata(key, value) VALUES('forecast_settings_migrated', 'true') "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value"
        )
        conn.commit()
    finally:
        conn.close()


def get_metadata_value(db_file: Path, key: str) -> str | None:
    conn = _connect(db_file)
    try:
        row = conn.execute("SELECT value FROM metadata WHERE key = ?", (key,)).fetchone()
        if not row:
            return None
        return str(row["value"])
    finally:
        conn.close()


def upsert_metadata_value(db_file: Path, key: str, value: str) -> None:
    conn = _connect(db_file)
    try:
        conn.execute("CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
        conn.execute(
            "INSERT INTO metadata(key, value) VALUES(?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )
        conn.commit()
    finally:
        conn.close()


def _row_to_ledger_seed(row: sqlite3.Row) -> LedgerSeed:
    return LedgerSeed(
        seed_id=str(row["seed_id"]),
        source_type=str(row["source_type"]),
        source_ref=str(row["source_ref"]) if row["source_ref"] is not None else None,
        entry_file=str(row["entry_file"]),
        base_currency=str(row["base_currency"]),
        status=str(row["status"]),
        last_error=str(row["last_error"]) if row["last_error"] is not None else None,
        created_at=str(row["created_at"]),
        updated_at=str(row["updated_at"]),
        last_refresh_utc=str(row["last_refresh_utc"]) if row["last_refresh_utc"] is not None else None,
    )


def create_ledger_seed(
    db_file: Path,
    *,
    seed_id: str,
    source_type: str,
    source_ref: str | None,
    entry_file: str,
    base_currency: str,
    status: str,
) -> LedgerSeed:
    now = _utc_now_iso()
    conn = _connect(db_file)
    try:
        ensure_seed_schema(conn)
        conn.execute(
            "INSERT INTO ledger_seeds("
            "seed_id, source_type, source_ref, entry_file, base_currency, status, "
            "last_error, created_at, updated_at, last_refresh_utc"
            ") VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)",
            (
                seed_id,
                source_type,
                source_ref,
                entry_file,
                base_currency,
                status,
                now,
                now,
            ),
        )
        row = conn.execute(
            "SELECT seed_id, source_type, source_ref, entry_file, base_currency, status, "
            "last_error, created_at, updated_at, last_refresh_utc "
            "FROM ledger_seeds WHERE seed_id = ?",
            (seed_id,),
        ).fetchone()
        conn.commit()
        if not row:
            raise RuntimeError("failed to read inserted seed")
        return _row_to_ledger_seed(row)
    finally:
        conn.close()


def list_ledger_seeds(db_file: Path) -> list[LedgerSeed]:
    conn = _connect(db_file)
    try:
        ensure_seed_schema(conn)
        rows = conn.execute(
            "SELECT seed_id, source_type, source_ref, entry_file, base_currency, status, "
            "last_error, created_at, updated_at, last_refresh_utc "
            "FROM ledger_seeds ORDER BY created_at DESC"
        ).fetchall()
        return [_row_to_ledger_seed(row) for row in rows]
    finally:
        conn.close()


def get_ledger_seed(db_file: Path, seed_id: str) -> LedgerSeed | None:
    conn = _connect(db_file)
    try:
        ensure_seed_schema(conn)
        row = conn.execute(
            "SELECT seed_id, source_type, source_ref, entry_file, base_currency, status, "
            "last_error, created_at, updated_at, last_refresh_utc "
            "FROM ledger_seeds WHERE seed_id = ?",
            (seed_id,),
        ).fetchone()
        if not row:
            return None
        return _row_to_ledger_seed(row)
    finally:
        conn.close()


def set_ledger_seed_status(
    db_file: Path,
    seed_id: str,
    *,
    status: str,
    last_error: str | None = None,
    last_refresh_utc: str | None = None,
) -> LedgerSeed | None:
    conn = _connect(db_file)
    try:
        ensure_seed_schema(conn)
        now = _utc_now_iso()
        conn.execute(
            "UPDATE ledger_seeds "
            "SET status = ?, last_error = ?, updated_at = ?, last_refresh_utc = COALESCE(?, last_refresh_utc) "
            "WHERE seed_id = ?",
            (status, last_error, now, last_refresh_utc, seed_id),
        )
        row = conn.execute(
            "SELECT seed_id, source_type, source_ref, entry_file, base_currency, status, "
            "last_error, created_at, updated_at, last_refresh_utc "
            "FROM ledger_seeds WHERE seed_id = ?",
            (seed_id,),
        ).fetchone()
        conn.commit()
        if not row:
            return None
        return _row_to_ledger_seed(row)
    finally:
        conn.close()


def get_last_refresh(db_file: Path) -> str | None:
    return get_metadata_value(db_file, "last_refresh_utc")


def _month_where(column: str, from_month: str | None, to_month: str | None) -> tuple[str, list[str]]:
    params: list[str] = []
    clauses: list[str] = []
    if from_month:
        clauses.append(f"{column} >= ?")
        params.append(from_month)
    if to_month:
        clauses.append(f"{column} <= ?")
        params.append(to_month)
    if not clauses:
        return "", params
    return " WHERE " + " AND ".join(clauses), params


def _next_month(month: str) -> str:
    year, mon = month.split("-")
    y = int(year)
    m = int(mon)
    if m == 12:
        return f"{y + 1:04d}-01"
    return f"{y:04d}-{m + 1:02d}"


def _month_sequence(start_month: str, end_month: str) -> list[str]:
    if start_month > end_month:
        return []
    out = [start_month]
    current = start_month
    while current < end_month:
        current = _next_month(current)
        out.append(current)
    return out


def read_net_worth(db_file: Path, from_date: str | None, to_date: str | None) -> list[NetWorthPoint]:
    conn = _connect(db_file)
    try:
        sql = "SELECT as_of_date, net_worth_cad FROM net_worth_daily"
        params: list[str] = []
        clauses: list[str] = []
        if from_date:
            clauses.append("as_of_date >= ?")
            params.append(from_date)
        if to_date:
            clauses.append("as_of_date <= ?")
            params.append(to_date)
        if clauses:
            sql += " WHERE " + " AND ".join(clauses)
        sql += " ORDER BY as_of_date"
        rows = conn.execute(sql, params).fetchall()
        return [NetWorthPoint(as_of_date=row["as_of_date"], net_worth_cad=row["net_worth_cad"]) for row in rows]
    finally:
        conn.close()


def read_spending(
    db_file: Path,
    from_month: str | None,
    to_month: str | None,
    group_by: str,
) -> list[SpendingPoint]:
    if group_by != "category":
        raise ValueError("Only group_by=category is currently supported")

    conn = _connect(db_file)
    try:
        sql = "SELECT month, category, amount_cad FROM spending_monthly"
        where_sql, params = _month_where("month", from_month, to_month)
        sql += where_sql
        sql += " ORDER BY month, category"
        rows = conn.execute(sql, params).fetchall()
        return [
            SpendingPoint(month=row["month"], category=row["category"], amount_cad=row["amount_cad"])
            for row in rows
        ]
    finally:
        conn.close()


def read_income(
    db_file: Path,
    from_month: str | None,
    to_month: str | None,
    group_by: str,
) -> list[IncomePoint]:
    if group_by != "category":
        raise ValueError("Only group_by=category is currently supported")

    conn = _connect(db_file)
    try:
        sql = "SELECT month, category, amount_cad FROM income_monthly"
        where_sql, params = _month_where("month", from_month, to_month)
        sql += where_sql
        sql += " ORDER BY month, category"
        rows = conn.execute(sql, params).fetchall()
        return [IncomePoint(month=row["month"], category=row["category"], amount_cad=row["amount_cad"]) for row in rows]
    finally:
        conn.close()


def read_spending_drilldown(
    db_file: Path,
    month: str,
    top_n: int,
) -> list[SpendingDrilldownCategory]:
    conn = _connect(db_file)
    try:
        total_rows = conn.execute(
            "SELECT category, amount_cad FROM spending_monthly WHERE month = ? ORDER BY amount_cad DESC, category",
            (month,),
        ).fetchall()
        posting_rows = conn.execute(
            "SELECT category, posting_date, payee, narration, amount_cad "
            "FROM spending_postings WHERE month = ? "
            "ORDER BY category, amount_cad DESC, posting_date DESC",
            (month,),
        ).fetchall()

        all_by_category: dict[str, list[SpendingDrilldownTransaction]] = {}
        for row in posting_rows:
            category = str(row["category"])
            existing = all_by_category.get(category, [])
            existing.append(
                SpendingDrilldownTransaction(
                    posting_date=str(row["posting_date"]),
                    payee=str(row["payee"] or ""),
                    narration=str(row["narration"] or ""),
                    amount_cad=float(row["amount_cad"]),
                )
            )
            all_by_category[category] = existing

        out: list[SpendingDrilldownCategory] = []
        for row in total_rows:
            category = str(row["category"])
            transactions = all_by_category.get(category, [])
            out.append(
                SpendingDrilldownCategory(
                    category=category,
                    amount_cad=float(row["amount_cad"]),
                    top_transactions=transactions[:top_n],
                    transactions=transactions,
                )
            )
        return out
    finally:
        conn.close()


def read_income_drilldown(
    db_file: Path,
    month: str,
    top_n: int,
) -> list[IncomeDrilldownCategory]:
    conn = _connect(db_file)
    try:
        total_rows = conn.execute(
            "SELECT category, amount_cad FROM income_monthly WHERE month = ? ORDER BY amount_cad DESC, category",
            (month,),
        ).fetchall()
        posting_rows = conn.execute(
            "SELECT category, posting_date, payee, narration, amount_cad "
            "FROM income_postings WHERE month = ? "
            "ORDER BY category, amount_cad DESC, posting_date DESC",
            (month,),
        ).fetchall()

        all_by_category: dict[str, list[IncomeDrilldownTransaction]] = {}
        for row in posting_rows:
            category = str(row["category"])
            existing = all_by_category.get(category, [])
            existing.append(
                IncomeDrilldownTransaction(
                    posting_date=str(row["posting_date"]),
                    payee=str(row["payee"] or ""),
                    narration=str(row["narration"] or ""),
                    amount_cad=float(row["amount_cad"]),
                )
            )
            all_by_category[category] = existing

        out: list[IncomeDrilldownCategory] = []
        for row in total_rows:
            category = str(row["category"])
            transactions = all_by_category.get(category, [])
            out.append(
                IncomeDrilldownCategory(
                    category=category,
                    amount_cad=float(row["amount_cad"]),
                    top_transactions=transactions[:top_n],
                    transactions=transactions,
                )
            )
        return out
    finally:
        conn.close()


def read_budgets(db_file: Path, month: str) -> list[BudgetPoint]:
    conn = _connect(db_file)
    try:
        rows = conn.execute(
            "SELECT month, category, suggested_cad, source_window_months, generated_at "
            "FROM budget_suggestions WHERE month = ? ORDER BY category",
            (month,),
        ).fetchall()
        return [
            BudgetPoint(
                month=row["month"],
                category=row["category"],
                suggested_cad=row["suggested_cad"],
                source_window_months=row["source_window_months"],
                generated_at=row["generated_at"],
            )
            for row in rows
        ]
    finally:
        conn.close()


def latest_budget_month(db_file: Path) -> str | None:
    conn = _connect(db_file)
    try:
        row = conn.execute("SELECT MAX(month) AS month FROM budget_suggestions").fetchone()
        if not row or not row["month"]:
            return None
        return str(row["month"])
    finally:
        conn.close()


def read_forecast(db_file: Path, months: int) -> list[ForecastPoint]:
    conn = _connect(db_file)
    try:
        rows = conn.execute(
            "SELECT month, predicted_expenses_cad, lower_cad, upper_cad, model_version, generated_at "
            "FROM forecast_monthly ORDER BY month LIMIT ?",
            (months,),
        ).fetchall()
        return [
            ForecastPoint(
                month=row["month"],
                predicted_expenses_cad=row["predicted_expenses_cad"],
                lower_cad=row["lower_cad"],
                upper_cad=row["upper_cad"],
                model_version=row["model_version"],
                generated_at=row["generated_at"],
            )
            for row in rows
        ]
    finally:
        conn.close()


def read_latest_forecast_run(db_file: Path) -> dict | None:
    conn = _connect(db_file)
    try:
        row = conn.execute(
            "SELECT generated_at, model_version, assumptions_json "
            "FROM forecast_run ORDER BY generated_at DESC LIMIT 1"
        ).fetchone()
        if not row:
            return None
        assumptions_raw = row["assumptions_json"]
        assumptions = json.loads(assumptions_raw) if assumptions_raw else None
        return {
            "generated_at": row["generated_at"],
            "model_version": row["model_version"],
            "assumptions": assumptions,
        }
    finally:
        conn.close()


def read_monthly_cashflow(
    db_file: Path,
    from_month: str | None,
    to_month: str | None,
) -> list[MonthlyCashflowPoint]:
    conn = _connect(db_file)
    try:
        where_sql, params = _month_where("month", from_month, to_month)
        spending_rows = conn.execute(
            "SELECT month, SUM(amount_cad) AS expenses_cad FROM spending_monthly"
            f"{where_sql} "
            "GROUP BY month ORDER BY month",
            params,
        ).fetchall()
        income_rows = conn.execute(
            "SELECT month, SUM(amount_cad) AS income_cad FROM income_monthly"
            f"{where_sql} "
            "GROUP BY month ORDER BY month",
            params,
        ).fetchall()

        spending_by_month = {str(row["month"]): float(row["expenses_cad"] or 0) for row in spending_rows}
        income_by_month = {str(row["month"]): float(row["income_cad"] or 0) for row in income_rows}
        existing_months = sorted(set(spending_by_month.keys()) | set(income_by_month.keys()))

        start_month = from_month or (existing_months[0] if existing_months else None)
        end_month = to_month or (existing_months[-1] if existing_months else None)
        if not start_month or not end_month:
            return []

        months = _month_sequence(start_month, end_month)
        out: list[MonthlyCashflowPoint] = []
        for month in months:
            income = income_by_month.get(month, 0.0)
            expenses = spending_by_month.get(month, 0.0)
            net = income - expenses
            savings_rate: float | None = None
            if income > 0:
                savings_rate = net / income
            out.append(
                MonthlyCashflowPoint(
                    month=month,
                    income_cad=income,
                    expenses_cad=expenses,
                    net_savings_cad=net,
                    savings_rate=savings_rate,
                )
            )
        return out
    finally:
        conn.close()


def _row_to_forecast_scenario(row: sqlite3.Row) -> ForecastV2Scenario:
    return ForecastV2Scenario(
        scenario_key=str(row["scenario_key"]),
        income_multiplier=float(row["income_multiplier"]),
        expense_multiplier=float(row["expense_multiplier"]),
        investing_multiplier=float(row["investing_multiplier"]),
        updated_at=str(row["updated_at"]),
    )


def _row_to_forecast_event(row: sqlite3.Row) -> ForecastV2Event:
    return ForecastV2Event(
        id=int(row["id"]),
        month=str(row["month"]),
        event_type=str(row["event_type"]),
        amount_cad=float(row["amount_cad"]),
        label=str(row["label"]),
        is_enabled=bool(int(row["is_enabled"])),
        updated_at=str(row["updated_at"]),
    )


def read_forecast_v2_settings(db_file: Path) -> ForecastV2Settings:
    conn = _connect(db_file)
    try:
        ensure_forecast_v2_schema(conn)
        row = conn.execute(
            "SELECT base_currency, default_horizon_months, starting_cash_mode, starting_cash_fixed_cad, "
            "starting_cash_account_regex, income_growth_annual_pct, expense_growth_annual_pct, "
            "monthly_investing_cad, calibration_lookback_months, calibration_min_activity_cad, "
            "updated_at FROM forecast_settings WHERE id = 1"
        ).fetchone()
        if not row:
            raise ValueError("Forecast v2 settings are not initialized")

        scenarios_rows = conn.execute(
            "SELECT scenario_key, income_multiplier, expense_multiplier, investing_multiplier, updated_at "
            "FROM forecast_scenarios ORDER BY CASE scenario_key "
            "WHEN 'base' THEN 1 WHEN 'conservative' THEN 2 WHEN 'optimistic' THEN 3 ELSE 4 END, scenario_key"
        ).fetchall()
        events_rows = conn.execute(
            "SELECT id, month, event_type, amount_cad, label, is_enabled, updated_at "
            "FROM forecast_events ORDER BY month, id"
        ).fetchall()

        return ForecastV2Settings(
            base_currency=str(row["base_currency"]),
            default_horizon_months=int(row["default_horizon_months"]),
            starting_cash_mode=str(row["starting_cash_mode"]),
            starting_cash_fixed_cad=float(row["starting_cash_fixed_cad"]),
            starting_cash_account_regex=str(row["starting_cash_account_regex"]),
            income_growth_annual_pct=float(row["income_growth_annual_pct"]),
            expense_growth_annual_pct=float(row["expense_growth_annual_pct"]),
            monthly_investing_cad=float(row["monthly_investing_cad"]),
            calibration_lookback_months=int(row["calibration_lookback_months"]),
            calibration_min_activity_cad=float(row["calibration_min_activity_cad"]),
            updated_at=str(row["updated_at"]),
            scenarios=[_row_to_forecast_scenario(item) for item in scenarios_rows],
            events=[_row_to_forecast_event(item) for item in events_rows],
        )
    finally:
        conn.close()


def write_forecast_v2_settings(
    db_file: Path,
    *,
    base_currency: str,
    default_horizon_months: int,
    starting_cash_mode: str,
    starting_cash_fixed_cad: float,
    starting_cash_account_regex: str,
    income_growth_annual_pct: float,
    expense_growth_annual_pct: float,
    monthly_investing_cad: float,
    calibration_lookback_months: int,
    calibration_min_activity_cad: float,
    scenarios: list[dict[str, object]],
    events: list[dict[str, object]],
) -> ForecastV2Settings:
    conn = _connect(db_file)
    try:
        ensure_forecast_v2_schema(conn)
        timestamp = _utc_now_iso()
        conn.execute("BEGIN")
        conn.execute(
            "INSERT INTO forecast_settings("
            "id, base_currency, default_horizon_months, starting_cash_mode, starting_cash_fixed_cad, "
            "starting_cash_account_regex, income_growth_annual_pct, expense_growth_annual_pct, "
            "monthly_investing_cad, calibration_lookback_months, calibration_min_activity_cad, updated_at"
            ") VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
            "ON CONFLICT(id) DO UPDATE SET "
            "base_currency=excluded.base_currency, "
            "default_horizon_months=excluded.default_horizon_months, "
            "starting_cash_mode=excluded.starting_cash_mode, "
            "starting_cash_fixed_cad=excluded.starting_cash_fixed_cad, "
            "starting_cash_account_regex=excluded.starting_cash_account_regex, "
            "income_growth_annual_pct=excluded.income_growth_annual_pct, "
            "expense_growth_annual_pct=excluded.expense_growth_annual_pct, "
            "monthly_investing_cad=excluded.monthly_investing_cad, "
            "calibration_lookback_months=excluded.calibration_lookback_months, "
            "calibration_min_activity_cad=excluded.calibration_min_activity_cad, "
            "updated_at=excluded.updated_at",
            (
                base_currency,
                default_horizon_months,
                starting_cash_mode,
                starting_cash_fixed_cad,
                starting_cash_account_regex,
                income_growth_annual_pct,
                expense_growth_annual_pct,
                monthly_investing_cad,
                calibration_lookback_months,
                calibration_min_activity_cad,
                timestamp,
            ),
        )

        conn.execute("DELETE FROM forecast_scenarios")
        for scenario in scenarios:
            conn.execute(
                "INSERT INTO forecast_scenarios(scenario_key, income_multiplier, expense_multiplier, investing_multiplier, updated_at) "
                "VALUES (?, ?, ?, ?, ?)",
                (
                    str(scenario["scenario_key"]),
                    float(scenario["income_multiplier"]),
                    float(scenario["expense_multiplier"]),
                    float(scenario["investing_multiplier"]),
                    timestamp,
                ),
            )

        conn.execute("DELETE FROM forecast_events")
        for event in events:
            month = str(event["month"])
            event_type = str(event["event_type"])
            amount_cad = float(event["amount_cad"])
            label = str(event["label"])
            is_enabled = bool(event.get("is_enabled", True))
            event_id = event.get("id")
            if isinstance(event_id, int) and event_id > 0:
                conn.execute(
                    "INSERT INTO forecast_events(id, month, event_type, amount_cad, label, is_enabled, updated_at) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (event_id, month, event_type, amount_cad, label, 1 if is_enabled else 0, timestamp),
                )
            else:
                conn.execute(
                    "INSERT INTO forecast_events(month, event_type, amount_cad, label, is_enabled, updated_at) "
                    "VALUES (?, ?, ?, ?, ?, ?)",
                    (month, event_type, amount_cad, label, 1 if is_enabled else 0, timestamp),
                )
        conn.commit()
    finally:
        conn.close()
    return read_forecast_v2_settings(db_file)


def read_forecast_history(db_file: Path, completed_only: bool = True) -> list[ForecastHistoryPoint]:
    conn = _connect(db_file)
    try:
        spending_rows = conn.execute(
            "SELECT month, SUM(amount_cad) AS expenses_cad FROM spending_monthly GROUP BY month ORDER BY month"
        ).fetchall()
        income_rows = conn.execute(
            "SELECT month, SUM(amount_cad) AS income_cad FROM income_monthly GROUP BY month ORDER BY month"
        ).fetchall()
    except sqlite3.OperationalError:
        return []
    finally:
        conn.close()

    try:
        spending_by_month = {str(row["month"]): float(row["expenses_cad"] or 0) for row in spending_rows}
        income_by_month = {str(row["month"]): float(row["income_cad"] or 0) for row in income_rows}
        existing_months = sorted(set(spending_by_month.keys()) | set(income_by_month.keys()))
        if not existing_months:
            return []

        current_month = datetime.now().strftime("%Y-%m")
        end_month = existing_months[-1]
        if completed_only and end_month >= current_month:
            end_month = _previous_month(current_month)
        start_month = existing_months[0]
        if end_month < start_month:
            return []

        months = _month_sequence(start_month, end_month)
        return [
            ForecastHistoryPoint(
                month=month,
                income_cad=income_by_month.get(month, 0.0),
                expenses_cad=spending_by_month.get(month, 0.0),
            )
            for month in months
        ]
    except ValueError:
        return []


def _previous_month(month: str) -> str:
    year, mon = month.split("-")
    y = int(year)
    m = int(mon)
    if m == 1:
        return f"{y - 1:04d}-12"
    return f"{y:04d}-{m - 1:02d}"


def read_latest_net_worth_value(db_file: Path) -> float | None:
    conn = _connect(db_file)
    try:
        row = conn.execute("SELECT net_worth_cad FROM net_worth_daily ORDER BY as_of_date DESC LIMIT 1").fetchone()
        if not row:
            return None
        return float(row["net_worth_cad"])
    except sqlite3.OperationalError:
        return None
    finally:
        conn.close()


def read_accounts_cash_balance(db_file: Path, account_regex: str) -> float | None:
    conn = _connect(db_file)
    try:
        rows = conn.execute("SELECT account, amount_cad FROM account_balances_latest").fetchall()
    except sqlite3.OperationalError:
        return None
    finally:
        conn.close()

    try:
        pattern = re.compile(account_regex)
    except re.error:
        return None
    total = 0.0
    matched = False
    for row in rows:
        account = str(row["account"])
        if pattern.search(account):
            total += float(row["amount_cad"])
            matched = True
    if not matched:
        return None
    return total


def write_forecast_v2_run(
    db_file: Path,
    *,
    generated_at: str,
    scenario_key: str,
    months: int,
    metrics: dict[str, object],
) -> None:
    conn = _connect(db_file)
    try:
        ensure_forecast_v2_schema(conn)
        conn.execute(
            "INSERT INTO forecast_v2_run(generated_at, scenario_key, months, metrics_json) VALUES (?, ?, ?, ?)",
            (generated_at, scenario_key, months, json.dumps(metrics)),
        )
        conn.commit()
    finally:
        conn.close()
