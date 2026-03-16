from __future__ import annotations

import json
import math
import re
import sqlite3
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path

from .beanquery import parse_rows, run_query
from .config import resolve_ingest_config
from .schema import ensure_schema

PAIR_LINK_PREFIXES = ("pair-",)


@dataclass(frozen=True)
class Rule:
    category: str
    pattern: re.Pattern[str]


@dataclass
class PairStats:
    expense_total: Decimal
    income_total: Decimal
    expense_count: int
    income_count: int


def _month_key(year: int, month: int) -> str:
    return f"{year:04d}-{month:02d}"


def _load_rules(config: dict, key: str) -> list[Rule]:
    out: list[Rule] = []
    for item in config.get(key, []):
        out.append(Rule(category=item["category"], pattern=re.compile(item["account_regex"])))
    return out


def _match_category(account: str, rules: list[Rule], fallback: str | None) -> str | None:
    for rule in rules:
        if rule.pattern.search(account):
            return rule.category
    return fallback


def _next_month(month: str) -> str:
    year, mon = month.split("-")
    y = int(year)
    m = int(mon)
    if m == 12:
        return f"{y + 1:04d}-01"
    return f"{y:04d}-{m + 1:02d}"


def _previous_month(month: str) -> str:
    year, mon = month.split("-")
    y = int(year)
    m = int(mon)
    if m == 1:
        return f"{y - 1:04d}-12"
    return f"{y:04d}-{m - 1:02d}"


def _month_sequence_ending(latest_month: str, count: int) -> list[str]:
    if count <= 0:
        return []
    current = latest_month
    out = [current]
    for _ in range(count - 1):
        current = _previous_month(current)
        out.append(current)
    out.reverse()
    return out


def _month_index(month: str) -> int:
    year, mon = month.split("-")
    return int(year) * 12 + int(mon)


def _month_of_year(month: str) -> int:
    return int(month.split("-")[1])


def _mean(values: list[Decimal]) -> Decimal:
    if not values:
        return Decimal("0")
    return sum(values, Decimal("0")) / Decimal(str(len(values)))


def _weighted_mean(values: list[Decimal]) -> Decimal:
    if not values:
        return Decimal("0")
    weighted_sum = Decimal("0")
    total_weight = Decimal("0")
    for index, value in enumerate(values, start=1):
        weight = Decimal(str(index))
        weighted_sum += value * weight
        total_weight += weight
    if total_weight == 0:
        return Decimal("0")
    return weighted_sum / total_weight


def _median(values: list[Decimal]) -> Decimal:
    if not values:
        return Decimal("0")
    sorted_vals = sorted(values)
    n = len(sorted_vals)
    mid = n // 2
    if n % 2 == 1:
        return sorted_vals[mid]
    return (sorted_vals[mid - 1] + sorted_vals[mid]) / Decimal("2")


def _stddev(values: list[Decimal], mean: Decimal) -> Decimal:
    if len(values) < 2:
        return Decimal("0")
    variance = sum((v - mean) * (v - mean) for v in values) / Decimal(str(len(values)))
    return Decimal(str(math.sqrt(float(variance))))


def _clamp_decimal(value: Decimal, lower: Decimal, upper: Decimal) -> Decimal:
    return min(upper, max(lower, value))


def _default_expense_category(account: str) -> str:
    if not account.startswith("Expenses:"):
        return "Other"
    parts = account.split(":")
    if len(parts) < 2 or not parts[1]:
        return "Other"
    base = parts[1].replace("-", " ").strip()
    if not base or base.lower() == "uncategorized":
        return "Other"
    return base


def _default_income_category(account: str) -> str:
    if not account.startswith("Income:"):
        return "OtherIncome"
    parts = account.split(":")
    if len(parts) < 2 or not parts[1]:
        return "OtherIncome"
    base = parts[1].replace("-", " ").strip()
    if not base:
        return "OtherIncome"
    return base


def _parse_links(raw_links: str) -> set[str]:
    if not raw_links:
        return set()
    return {part.strip() for part in raw_links.split(",") if part.strip()}


def _extract_pair_links(raw_links: str) -> set[str]:
    links = _parse_links(raw_links)
    return {
        link
        for link in links
        if any(link.startswith(prefix) for prefix in PAIR_LINK_PREFIXES)
    }


def _completed_pair_links(ledger_file: Path, base_currency: str) -> set[str]:
    rows = run_query(
        ledger_file,
        "SELECT account, links, currency, number "
        "WHERE account ~ '^(Expenses|Income):' "
        "ORDER BY date, account;",
    )
    pair_totals: dict[str, PairStats] = {}
    for row in parse_rows(rows):
        account = row[0]
        raw_links = row[1] if len(row) > 1 else ""
        currency = row[2] if len(row) > 2 else ""
        amount = Decimal(row[3]) if len(row) > 3 else Decimal("0")
        if currency != base_currency:
            continue
        pair_links = _extract_pair_links(raw_links)
        if not pair_links:
            continue
        for link in pair_links:
            stats = pair_totals.setdefault(
                link,
                PairStats(
                    expense_total=Decimal("0"),
                    income_total=Decimal("0"),
                    expense_count=0,
                    income_count=0,
                ),
            )
            if account.startswith("Expenses:"):
                stats.expense_total += amount
                stats.expense_count += 1
            elif account.startswith("Income:"):
                stats.income_total += amount
                stats.income_count += 1

    completed: set[str] = set()
    tolerance = Decimal("0.01")
    for link, stats in pair_totals.items():
        if stats.expense_count < 1 or stats.income_count < 1:
            continue
        net = stats.expense_total + stats.income_total
        if abs(net) <= tolerance:
            completed.add(link)
    return completed


def compute_net_worth_daily(ledger_file: Path) -> list[tuple[str, Decimal]]:
    rows = run_query(
        ledger_file,
        "SELECT date, sum(number) "
        "WHERE account ~ '^(Assets|Liabilities):' AND currency = 'CAD' "
        "GROUP BY date ORDER BY date;",
    )
    parsed = parse_rows(rows)
    points: list[tuple[str, Decimal]] = []
    running = Decimal("0")
    for row in parsed:
        as_of = row[0]
        delta = Decimal(row[1])
        running += delta
        points.append((as_of, running))
    return points


def compute_account_balances_latest(
    ledger_file: Path,
    base_currency: str,
) -> list[tuple[str, Decimal]]:
    rows = run_query(
        ledger_file,
        "SELECT account, sum(number) "
        f"WHERE account ~ '^(Assets|Liabilities):' AND currency = '{base_currency}' "
        "GROUP BY account ORDER BY account;",
    )
    return [(row[0], Decimal(row[1])) for row in parse_rows(rows)]


def compute_monthly_spending(
    ledger_file: Path,
    budget_config_file: Path,
    excluded_pair_links: set[str] | None = None,
) -> tuple[dict[str, dict[str, Decimal]], list[str], dict]:
    pair_links = excluded_pair_links or set()
    config = json.loads(budget_config_file.read_text())
    expense_rules = _load_rules(config, "expense_rules")
    base_currency = config.get("base_currency", "CAD")

    rows = run_query(
        ledger_file,
        "SELECT year, month, account, currency, number, links "
        "WHERE account ~ '^Expenses:' "
        "ORDER BY year, month, date, account;",
    )

    monthly = defaultdict(lambda: defaultdict(Decimal))
    seen: set[str] = set()

    for row in parse_rows(rows):
        year, month = int(row[0]), int(row[1])
        account, ccy, amount = row[2], row[3], Decimal(row[4])
        raw_links = row[5] if len(row) > 5 else ""
        if ccy != base_currency:
            continue
        if _extract_pair_links(raw_links) & pair_links:
            continue
        key = _month_key(year, month)
        seen.add(key)
        category = _match_category(account, expense_rules, _default_expense_category(account))
        monthly[key][category] += amount

    months = sorted(seen)
    return monthly, months, config


def compute_spending_postings(
    ledger_file: Path,
    budget_config_file: Path,
    excluded_pair_links: set[str] | None = None,
) -> list[tuple[str, str, str, str, str, Decimal]]:
    pair_links = excluded_pair_links or set()
    config = json.loads(budget_config_file.read_text())
    expense_rules = _load_rules(config, "expense_rules")
    base_currency = config.get("base_currency", "CAD")

    rows = run_query(
        ledger_file,
        "SELECT year, month, date, account, payee, narration, currency, number, links "
        "WHERE account ~ '^Expenses:' "
        "ORDER BY date, account;",
    )

    postings: list[tuple[str, str, str, str, str, Decimal]] = []
    for row in parse_rows(rows):
        year, month = int(row[0]), int(row[1])
        posting_date = row[2]
        account = row[3]
        payee = row[4] if len(row) > 4 else ""
        narration = row[5] if len(row) > 5 else ""
        ccy = row[6] if len(row) > 6 else ""
        amount = Decimal(row[7]) if len(row) > 7 else Decimal("0")
        raw_links = row[8] if len(row) > 8 else ""
        if ccy != base_currency:
            continue
        if _extract_pair_links(raw_links) & pair_links:
            continue

        month_key = _month_key(year, month)
        category = _match_category(account, expense_rules, _default_expense_category(account))
        postings.append((month_key, category, posting_date, payee, narration, amount))

    return postings


def compute_monthly_income(
    ledger_file: Path,
    budget_config_file: Path,
    excluded_pair_links: set[str] | None = None,
) -> tuple[dict[str, dict[str, Decimal]], list[str], dict]:
    pair_links = excluded_pair_links or set()
    config = json.loads(budget_config_file.read_text())
    income_rules = _load_rules(config, "income_rules")
    base_currency = config.get("base_currency", "CAD")

    rows = run_query(
        ledger_file,
        "SELECT year, month, account, currency, number, links "
        "WHERE account ~ '^Income:' "
        "ORDER BY year, month, date, account;",
    )

    monthly = defaultdict(lambda: defaultdict(Decimal))
    seen: set[str] = set()

    for row in parse_rows(rows):
        year, month = int(row[0]), int(row[1])
        account, ccy, raw_amount = row[2], row[3], Decimal(row[4])
        raw_links = row[5] if len(row) > 5 else ""
        if ccy != base_currency:
            continue
        if _extract_pair_links(raw_links) & pair_links:
            continue

        # Income postings are typically negative in Beancount. Store as positive inflow.
        amount = -raw_amount
        key = _month_key(year, month)
        seen.add(key)
        category = _match_category(account, income_rules, _default_income_category(account))
        monthly[key][category] += amount

    months = sorted(seen)
    return monthly, months, config


def compute_income_postings(
    ledger_file: Path,
    budget_config_file: Path,
    excluded_pair_links: set[str] | None = None,
) -> list[tuple[str, str, str, str, str, Decimal]]:
    pair_links = excluded_pair_links or set()
    config = json.loads(budget_config_file.read_text())
    income_rules = _load_rules(config, "income_rules")
    base_currency = config.get("base_currency", "CAD")

    rows = run_query(
        ledger_file,
        "SELECT year, month, date, account, payee, narration, currency, number, links "
        "WHERE account ~ '^Income:' "
        "ORDER BY date, account;",
    )

    postings: list[tuple[str, str, str, str, str, Decimal]] = []
    for row in parse_rows(rows):
        year, month = int(row[0]), int(row[1])
        posting_date = row[2]
        account = row[3]
        payee = row[4] if len(row) > 4 else ""
        narration = row[5] if len(row) > 5 else ""
        ccy = row[6] if len(row) > 6 else ""
        raw_amount = Decimal(row[7]) if len(row) > 7 else Decimal("0")
        raw_links = row[8] if len(row) > 8 else ""
        if ccy != base_currency:
            continue
        if _extract_pair_links(raw_links) & pair_links:
            continue

        amount = -raw_amount
        month_key = _month_key(year, month)
        category = _match_category(account, income_rules, _default_income_category(account))
        postings.append((month_key, category, posting_date, payee, narration, amount))

    return postings


def _default_liability_category(account: str) -> str:
    if not account.startswith("Liabilities:"):
        return "Other"
    parts = account.split(":")
    if len(parts) < 2 or not parts[1]:
        return "Other"
    base = parts[1].replace("-", " ").strip()
    if not base:
        return "Other"
    return base


def compute_liability_payments(
    ledger_file: Path,
    budget_config_file: Path,
) -> tuple[dict[str, dict[str, Decimal]], list[str]]:
    config = json.loads(budget_config_file.read_text())
    liability_rules = _load_rules(config, "liability_payment_rules")
    base_currency = config.get("base_currency", "CAD")

    rows = run_query(
        ledger_file,
        "SELECT year, month, account, currency, number "
        "WHERE account ~ '^Liabilities:' "
        "ORDER BY year, month, date, account;",
    )

    monthly: dict[str, dict[str, Decimal]] = defaultdict(lambda: defaultdict(Decimal))
    seen: set[str] = set()

    for row in parse_rows(rows):
        year, month = int(row[0]), int(row[1])
        account, ccy, amount = row[2], row[3], Decimal(row[4])
        if ccy != base_currency:
            continue
        # Only positive amounts = debt payments (reducing liability)
        if amount <= 0:
            continue
        key = _month_key(year, month)
        seen.add(key)
        category = _match_category(account, liability_rules, None)
        if category is None:
            continue
        monthly[key][category] += amount

    months = sorted(seen)
    return monthly, months


def compute_liability_payment_postings(
    ledger_file: Path,
    budget_config_file: Path,
) -> list[tuple[str, str, str, str, str, Decimal]]:
    config = json.loads(budget_config_file.read_text())
    liability_rules = _load_rules(config, "liability_payment_rules")
    base_currency = config.get("base_currency", "CAD")

    rows = run_query(
        ledger_file,
        "SELECT year, month, date, account, payee, narration, currency, number "
        "WHERE account ~ '^Liabilities:' "
        "ORDER BY date, account;",
    )

    postings: list[tuple[str, str, str, str, str, Decimal]] = []
    for row in parse_rows(rows):
        year, month = int(row[0]), int(row[1])
        posting_date = row[2]
        account = row[3]
        payee = row[4] if len(row) > 4 else ""
        narration = row[5] if len(row) > 5 else ""
        ccy = row[6] if len(row) > 6 else ""
        amount = Decimal(row[7]) if len(row) > 7 else Decimal("0")
        if ccy != base_currency:
            continue
        if amount <= 0:
            continue

        month_key = _month_key(year, month)
        category = _match_category(account, liability_rules, None)
        if category is None:
            continue
        postings.append((month_key, category, posting_date, payee, narration, amount))

    return postings


def compute_budget_suggestions(
    monthly_spending: dict[str, dict[str, Decimal]],
    months: list[str],
    lookback_months: int = 6,
) -> tuple[str, dict[str, Decimal]]:
    if not months:
        return "", {}

    target_month = _next_month(months[-1])
    trailing = months[-lookback_months:]

    categories: set[str] = set()
    for month in trailing:
        categories.update(monthly_spending[month].keys())

    suggestions: dict[str, Decimal] = {}
    for category in sorted(categories):
        values = [monthly_spending[m].get(category, Decimal("0")) for m in trailing]
        suggestions[category] = _mean(values).quantize(Decimal("0.01"))
    return target_month, suggestions


def compute_forecast(
    monthly_spending: dict[str, dict[str, Decimal]],
    months: list[str],
    months_ahead: int = 6,
    lookback_months: int = 12,
) -> tuple[list[tuple[str, Decimal, Decimal, Decimal]], dict]:
    if not months:
        assumptions = {
            "method": "recent_weighted_trend_v2",
            "lookback_months": 0,
            "history_window": None,
            "baseline_cad": 0.0,
            "trend_cad_per_month": 0.0,
            "volatility_cad": 0.0,
            "seasonal_factors": {},
            "seasonal_support_months": {},
            "notes": ["No historical spending months available."],
        }
        return [], assumptions

    monthly_totals: dict[str, Decimal] = {}
    for month in months:
        monthly_totals[month] = sum(monthly_spending[month].values(), Decimal("0"))

    latest_month = months[-1]
    history_months = _month_sequence_ending(latest_month, max(3, lookback_months))
    history_values = [monthly_totals.get(month, Decimal("0")) for month in history_months]

    baseline = _weighted_mean(history_values)
    if baseline <= 0:
        non_zero = [value for value in history_values if value > 0]
        baseline = _mean(non_zero) if non_zero else Decimal("0")

    deltas = [history_values[i] - history_values[i - 1] for i in range(1, len(history_values))]
    trend = _median(deltas[-6:]) if deltas else Decimal("0")
    max_trend = baseline * Decimal("0.15")
    if max_trend > 0:
        trend = _clamp_decimal(trend, -max_trend, max_trend)

    history_mean = _mean(history_values)
    sigma = _stddev(history_values, history_mean)
    if sigma == 0 and baseline > 0:
        sigma = baseline * Decimal("0.15")

    seasonal_factors: dict[int, Decimal] = {}
    seasonal_support: dict[str, int] = {}
    for month_num in range(1, 13):
        samples = [
            monthly_totals.get(month, Decimal("0"))
            for month in history_months
            if _month_of_year(month) == month_num and monthly_totals.get(month, Decimal("0")) > 0
        ]
        seasonal_support[f"{month_num:02d}"] = len(samples)
        if len(samples) >= 2 and baseline > 0:
            raw_factor = _mean(samples) / baseline
            seasonal_factors[month_num] = _clamp_decimal(raw_factor, Decimal("0.80"), Decimal("1.20"))

    output: list[tuple[str, Decimal, Decimal, Decimal]] = []
    current = latest_month
    for step in range(1, months_ahead + 1):
        current = _next_month(current)
        month_num = _month_of_year(current)
        seasonal_factor = seasonal_factors.get(month_num, Decimal("1"))

        predicted = baseline * seasonal_factor + trend * Decimal(str(step))
        predicted = max(Decimal("0"), predicted)

        spread = max(sigma * Decimal("0.80"), baseline * Decimal("0.10"))
        lower = max(Decimal("0"), predicted - spread)
        upper = predicted + spread

        output.append(
            (
                current,
                predicted.quantize(Decimal("0.01")),
                lower.quantize(Decimal("0.01")),
                upper.quantize(Decimal("0.01")),
            )
        )

    assumptions = {
        "method": "recent_weighted_trend_v2",
        "lookback_months": len(history_months),
        "history_window": {"from": history_months[0], "to": history_months[-1]},
        "baseline_cad": float(baseline.quantize(Decimal("0.01"))),
        "trend_cad_per_month": float(trend.quantize(Decimal("0.01"))),
        "volatility_cad": float(sigma.quantize(Decimal("0.01"))),
        "seasonal_factors": {
            f"{month_num:02d}": float(factor.quantize(Decimal("0.01")))
            for month_num, factor in seasonal_factors.items()
        },
        "seasonal_support_months": seasonal_support,
        "notes": [
            "Forecast uses weighted average of recent months, bounded trend, and optional seasonality.",
            "Seasonality is only used when at least 2 non-zero samples exist for that calendar month.",
            "Uncertainty band is based on recent volatility with a minimum spread floor.",
        ],
    }

    return output, assumptions


def refresh(
    ledger_file: Path | None = None,
    budget_config_file: Path | None = None,
    db_file: Path | None = None,
) -> None:
    resolved = resolve_ingest_config(
        ledger_override=ledger_file,
        budget_config_override=budget_config_file,
        db_override=db_file,
    )
    ledger_file = resolved.ledger_file
    budget_config_file = resolved.budget_config_file
    db_file = resolved.db_file

    config = json.loads(budget_config_file.read_text())
    base_currency = config.get("base_currency", "CAD")
    excluded_pair_links = _completed_pair_links(ledger_file, base_currency=base_currency)
    net_worth_points = compute_net_worth_daily(ledger_file)
    account_balances = compute_account_balances_latest(ledger_file, base_currency=base_currency)
    monthly_spending, months, _config = compute_monthly_spending(
        ledger_file,
        budget_config_file,
        excluded_pair_links=excluded_pair_links,
    )
    monthly_income, _income_months, _ = compute_monthly_income(
        ledger_file,
        budget_config_file,
        excluded_pair_links=excluded_pair_links,
    )
    spending_postings = compute_spending_postings(
        ledger_file,
        budget_config_file,
        excluded_pair_links=excluded_pair_links,
    )
    liability_monthly, liability_months = compute_liability_payments(
        ledger_file,
        budget_config_file,
    )
    liability_postings = compute_liability_payment_postings(
        ledger_file,
        budget_config_file,
    )
    # Merge liability payments into spending data
    for month_key, cats in liability_monthly.items():
        for category, amount in cats.items():
            monthly_spending[month_key][category] += amount
    months = sorted(set(months) | set(liability_months))
    spending_postings.extend(liability_postings)

    income_postings = compute_income_postings(
        ledger_file,
        budget_config_file,
        excluded_pair_links=excluded_pair_links,
    )
    budget_month, budgets = compute_budget_suggestions(monthly_spending, months, lookback_months=6)
    model_version = "recent_weighted_trend_v2"
    forecast, forecast_assumptions = compute_forecast(
        monthly_spending,
        months,
        months_ahead=6,
        lookback_months=12,
    )

    db_file.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_file)
    conn.row_factory = sqlite3.Row
    try:
        ensure_schema(conn)
        conn.execute("BEGIN")
        conn.execute("DELETE FROM net_worth_daily")
        conn.execute("DELETE FROM spending_monthly")
        conn.execute("DELETE FROM spending_postings")
        conn.execute("DELETE FROM income_monthly")
        conn.execute("DELETE FROM income_postings")
        conn.execute("DELETE FROM account_balances_latest")
        conn.execute("DELETE FROM budget_suggestions")
        conn.execute("DELETE FROM forecast_monthly")
        conn.execute("DELETE FROM forecast_run")

        conn.executemany(
            "INSERT INTO net_worth_daily(as_of_date, net_worth_cad) VALUES (?, ?)",
            [(date_key, float(amount)) for date_key, amount in net_worth_points],
        )
        conn.executemany(
            "INSERT INTO account_balances_latest(account, amount_cad) VALUES (?, ?)",
            [(account, float(amount)) for account, amount in account_balances],
        )

        spending_rows: list[tuple[str, str, float]] = []
        for month in months:
            for category, amount in monthly_spending[month].items():
                spending_rows.append((month, category, float(amount)))
        conn.executemany(
            "INSERT INTO spending_monthly(month, category, amount_cad) VALUES (?, ?, ?)",
            spending_rows,
        )

        conn.executemany(
            "INSERT INTO spending_postings(month, category, posting_date, payee, narration, amount_cad) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            [
                (month, category, posting_date, payee, narration, float(amount))
                for month, category, posting_date, payee, narration, amount in spending_postings
            ],
        )

        income_rows: list[tuple[str, str, float]] = []
        for month in sorted(monthly_income.keys()):
            for category, amount in monthly_income[month].items():
                income_rows.append((month, category, float(amount)))
        conn.executemany(
            "INSERT INTO income_monthly(month, category, amount_cad) VALUES (?, ?, ?)",
            income_rows,
        )

        conn.executemany(
            "INSERT INTO income_postings(month, category, posting_date, payee, narration, amount_cad) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            [
                (month, category, posting_date, payee, narration, float(amount))
                for month, category, posting_date, payee, narration, amount in income_postings
            ],
        )

        generated_at = datetime.now(UTC).isoformat()
        conn.executemany(
            "INSERT INTO budget_suggestions(month, category, suggested_cad, source_window_months, generated_at) "
            "VALUES (?, ?, ?, ?, ?)",
            [
                (budget_month, category, float(amount), 6, generated_at)
                for category, amount in budgets.items()
            ],
        )

        conn.executemany(
            "INSERT INTO forecast_monthly(month, predicted_expenses_cad, lower_cad, upper_cad, model_version, generated_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            [
                (month, float(pred), float(low), float(high), model_version, generated_at)
                for month, pred, low, high in forecast
            ],
        )

        conn.execute(
            "INSERT INTO forecast_run(generated_at, model_version, assumptions_json) VALUES (?, ?, ?)",
            (generated_at, model_version, json.dumps(forecast_assumptions)),
        )

        conn.execute(
            "INSERT INTO metadata(key, value) VALUES('last_refresh_utc', ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (generated_at,),
        )
        conn.execute(
            "INSERT INTO metadata(key, value) VALUES('projection_excluded_pair_links', ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (json.dumps(sorted(excluded_pair_links)),),
        )
        conn.execute(
            "INSERT INTO metadata(key, value) VALUES('projection_excluded_pair_links_count', ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (str(len(excluded_pair_links)),),
        )
        conn.commit()
    finally:
        conn.close()
