from __future__ import annotations

import json
import re
import sqlite3
import statistics
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

REQUIRED_INGEST_ANALYTICS_TABLES: tuple[str, ...] = (
    "net_worth_daily",
    "spending_monthly",
    "spending_postings",
    "income_monthly",
    "income_postings",
    "account_balances_latest",
    "budget_suggestions",
)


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
class MonthlyCashflowPoint:
    month: str
    income_cad: float
    expenses_cad: float
    net_savings_cad: float
    savings_rate: float | None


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


@dataclass(frozen=True)
class BudgetOverride:
    month: str
    category: str
    amount_cad: float
    updated_at: str


@dataclass(frozen=True)
class CategoryClassification:
    category: str
    category_type: str  # "fixed" | "non_monthly_fixed" | "discretionary"
    cv: float
    mean_cad: float
    median_cad: float
    recommended_cad: float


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


def missing_ingest_analytics_tables(
    db_file: Path,
    required_tables: tuple[str, ...] = REQUIRED_INGEST_ANALYTICS_TABLES,
) -> list[str]:
    conn = _connect(db_file)
    try:
        rows = conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
        ).fetchall()
    finally:
        conn.close()

    existing = {str(row["name"]) for row in rows}
    return [table for table in required_tables if table not in existing]


def _utc_now_iso() -> str:
    return datetime.now(UTC).isoformat()


def ensure_seed_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(SEED_SCHEMA_SQL)


def get_metadata_value(db_file: Path, key: str) -> str | None:
    conn = _connect(db_file)
    try:
        row = conn.execute("SELECT value FROM metadata WHERE key = ?", (key,)).fetchone()
        if not row:
            return None
        return str(row["value"])
    except sqlite3.OperationalError:
        return None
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


def _compute_cutoff_month(lookback_months: int) -> str:
    now = datetime.now(UTC)
    total = now.year * 12 + (now.month - 1) - lookback_months
    year = total // 12
    month = (total % 12) + 1
    return f"{year:04d}-{month:02d}"


def classify_categories(
    db_file: Path,
    lookback_months: int = 12,
    type_overrides: dict[str, str] | None = None,
) -> list[CategoryClassification]:
    cutoff = _compute_cutoff_month(lookback_months)
    current_month = datetime.now(UTC).strftime("%Y-%m")
    conn = _connect(db_file)
    try:
        rows = conn.execute(
            "SELECT category, month, amount_cad FROM spending_monthly WHERE month >= ? AND month < ? ORDER BY category, month DESC",
            (cutoff, current_month),
        ).fetchall()
    finally:
        conn.close()

    by_category: dict[str, list[tuple[str, float]]] = {}
    for row in rows:
        category = str(row["category"])
        month = str(row["month"])
        amount = float(row["amount_cad"])
        if category not in by_category:
            by_category[category] = []
        by_category[category].append((month, amount))

    results: list[CategoryClassification] = []
    for category, entries in by_category.items():
        amounts = [amt for _, amt in entries]
        if not amounts:
            continue
        mean_cad = statistics.mean(amounts)
        if len(amounts) >= 2 and mean_cad > 0:
            stdev = statistics.stdev(amounts)
            cv = stdev / mean_cad
        else:
            cv = 0.0
        if type_overrides and category in type_overrides:
            category_type = type_overrides[category]
        else:
            category_type = "fixed" if cv < 0.15 else "discretionary"
        median_cad = statistics.median(amounts)
        recent_nonzero = [amt for _, amt in entries[:3] if amt > 0]
        if category_type in ("fixed", "non_monthly_fixed"):
            recommended_cad = mean_cad
        else:
            recommended_cad = statistics.median(recent_nonzero) if recent_nonzero else mean_cad
        results.append(
            CategoryClassification(
                category=category,
                category_type=category_type,
                cv=cv,
                mean_cad=mean_cad,
                median_cad=median_cad,
                recommended_cad=recommended_cad,
            )
        )

    results.sort(key=lambda c: -c.mean_cad)
    return results


def read_annual_spending_actuals(db_file: Path, year: str) -> list[SpendingPoint]:
    conn = _connect(db_file)
    try:
        rows = conn.execute(
            "SELECT month, category, amount_cad FROM spending_monthly WHERE month LIKE ? ORDER BY month, category",
            (f"{year}-%",),
        ).fetchall()
        return [SpendingPoint(month=str(r["month"]), category=str(r["category"]), amount_cad=float(r["amount_cad"])) for r in rows]
    finally:
        conn.close()


def read_annual_income_totals(db_file: Path, year: str) -> dict[str, float]:
    conn = _connect(db_file)
    try:
        rows = conn.execute(
            "SELECT month, SUM(amount_cad) AS total FROM income_monthly WHERE month LIKE ? GROUP BY month",
            (f"{year}-%",),
        ).fetchall()
        return {str(r["month"]): float(r["total"]) for r in rows}
    finally:
        conn.close()


def read_annual_income_by_category(db_file: Path, year: str) -> dict[str, dict[str, float]]:
    conn = _connect(db_file)
    try:
        rows = conn.execute(
            "SELECT month, category, amount_cad FROM income_monthly WHERE month LIKE ? ORDER BY month, category",
            (f"{year}-%",),
        ).fetchall()
        result: dict[str, dict[str, float]] = {}
        for r in rows:
            month = str(r["month"])
            cat = str(r["category"])
            if month not in result:
                result[month] = {}
            result[month][cat] = float(r["amount_cad"])
        return result
    finally:
        conn.close()


def read_budget_overrides(db_file: Path, year: str) -> list[BudgetOverride]:
    conn = _connect(db_file)
    try:
        rows = conn.execute(
            "SELECT month, category, amount_cad, updated_at FROM budget_overrides WHERE month LIKE ? ORDER BY month, category",
            (f"{year}-%",),
        ).fetchall()
        return [
            BudgetOverride(
                month=str(r["month"]),
                category=str(r["category"]),
                amount_cad=float(r["amount_cad"]),
                updated_at=str(r["updated_at"]),
            )
            for r in rows
        ]
    except sqlite3.OperationalError:
        return []
    finally:
        conn.close()


def upsert_budget_override(db_file: Path, month: str, category: str, amount_cad: float) -> BudgetOverride:
    updated_at = datetime.now(UTC).isoformat()
    conn = _connect(db_file)
    try:
        conn.execute(
            "INSERT INTO budget_overrides(month, category, amount_cad, updated_at) VALUES (?, ?, ?, ?) "
            "ON CONFLICT(month, category) DO UPDATE SET amount_cad=excluded.amount_cad, updated_at=excluded.updated_at",
            (month, category, amount_cad, updated_at),
        )
        conn.commit()
    finally:
        conn.close()
    return BudgetOverride(month=month, category=category, amount_cad=amount_cad, updated_at=updated_at)


def delete_budget_override(db_file: Path, month: str, category: str) -> bool:
    conn = _connect(db_file)
    try:
        rowcount = conn.execute(
            "DELETE FROM budget_overrides WHERE month = ? AND category = ?",
            (month, category),
        ).rowcount
        conn.commit()
        return rowcount > 0
    finally:
        conn.close()


def read_budget_savings_accounts(db_file: Path) -> list[str]:
    try:
        conn = _connect(db_file)
        try:
            rows = conn.execute("SELECT account FROM budget_savings_accounts ORDER BY account").fetchall()
            return [str(r["account"]) for r in rows]
        finally:
            conn.close()
    except sqlite3.OperationalError:
        return []


def add_budget_savings_account(db_file: Path, account: str) -> bool:
    conn = _connect(db_file)
    try:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS budget_savings_accounts "
            "(account TEXT PRIMARY KEY, added_at TEXT NOT NULL)"
        )
        rowcount = conn.execute(
            "INSERT OR IGNORE INTO budget_savings_accounts(account, added_at) VALUES (?, ?)",
            (account, datetime.now(UTC).isoformat()),
        ).rowcount
        conn.commit()
        return rowcount > 0
    finally:
        conn.close()


def remove_budget_savings_account(db_file: Path, account: str) -> bool:
    conn = _connect(db_file)
    try:
        rowcount = conn.execute(
            "DELETE FROM budget_savings_accounts WHERE account = ?",
            (account,),
        ).rowcount
        conn.commit()
        return rowcount > 0
    finally:
        conn.close()


def read_all_asset_accounts(db_file: Path) -> list[str]:
    try:
        conn = _connect(db_file)
        try:
            rows = conn.execute(
                "SELECT account FROM account_balances_latest WHERE account LIKE 'Assets:%' ORDER BY account"
            ).fetchall()
            return [str(r["account"]) for r in rows]
        finally:
            conn.close()
    except sqlite3.OperationalError:
        return []


def read_category_type_overrides(db_file: Path) -> dict[str, str]:
    try:
        conn = _connect(db_file)
        try:
            rows = conn.execute("SELECT category, category_type FROM budget_category_type_overrides").fetchall()
            return {str(r["category"]): str(r["category_type"]) for r in rows}
        finally:
            conn.close()
    except sqlite3.OperationalError:
        return {}


def set_category_type_override(db_file: Path, category: str, category_type: str) -> None:
    conn = _connect(db_file)
    try:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS budget_category_type_overrides "
            "(category TEXT PRIMARY KEY, category_type TEXT NOT NULL "
            "CHECK(category_type IN ('fixed', 'non_monthly_fixed', 'discretionary')), "
            "updated_at TEXT NOT NULL)"
        )
        conn.execute(
            "INSERT INTO budget_category_type_overrides(category, category_type, updated_at) VALUES (?, ?, ?) "
            "ON CONFLICT(category) DO UPDATE SET category_type=excluded.category_type, updated_at=excluded.updated_at",
            (category, category_type, _utc_now_iso()),
        )
        conn.commit()
    finally:
        conn.close()


def remove_category_type_override(db_file: Path, category: str) -> bool:
    conn = _connect(db_file)
    try:
        rowcount = conn.execute(
            "DELETE FROM budget_category_type_overrides WHERE category = ?",
            (category,),
        ).rowcount
        conn.commit()
        return rowcount > 0
    except sqlite3.OperationalError:
        return False
    finally:
        conn.close()


def read_hidden_categories(db_file: Path) -> set[str]:
    try:
        conn = _connect(db_file)
        try:
            rows = conn.execute("SELECT category FROM budget_hidden_categories").fetchall()
            return {str(r["category"]) for r in rows}
        finally:
            conn.close()
    except sqlite3.OperationalError:
        return set()


def hide_budget_category(db_file: Path, category: str) -> bool:
    conn = _connect(db_file)
    try:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS budget_hidden_categories "
            "(category TEXT PRIMARY KEY, hidden_at TEXT NOT NULL)"
        )
        rowcount = conn.execute(
            "INSERT OR IGNORE INTO budget_hidden_categories(category, hidden_at) VALUES (?, ?)",
            (category, _utc_now_iso()),
        ).rowcount
        conn.commit()
        return rowcount > 0
    finally:
        conn.close()


def unhide_budget_category(db_file: Path, category: str) -> bool:
    conn = _connect(db_file)
    try:
        rowcount = conn.execute(
            "DELETE FROM budget_hidden_categories WHERE category = ?",
            (category,),
        ).rowcount
        conn.commit()
        return rowcount > 0
    except sqlite3.OperationalError:
        return False
    finally:
        conn.close()


def compute_income_estimates(db_file: Path, max_lookback_months: int = 12) -> dict[str, float]:
    current_month = datetime.now(UTC).strftime("%Y-%m")
    conn = _connect(db_file)
    try:
        rows = conn.execute(
            "SELECT DISTINCT month FROM income_monthly WHERE month < ? ORDER BY month DESC LIMIT ?",
            (current_month, max_lookback_months),
        ).fetchall()
        if not rows:
            return {}
        recent_months = {str(r["month"]) for r in rows}
        data_rows = conn.execute(
            "SELECT month, category, amount_cad FROM income_monthly WHERE month IN ({}) ORDER BY category".format(
                ",".join("?" for _ in recent_months)
            ),
            list(recent_months),
        ).fetchall()
    finally:
        conn.close()

    from collections import defaultdict
    cat_amounts: dict[str, list[float]] = defaultdict(list)
    for r in data_rows:
        cat_amounts[str(r["category"])].append(float(r["amount_cad"]))

    return {cat: statistics.mean(amounts) for cat, amounts in cat_amounts.items()}
