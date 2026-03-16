from __future__ import annotations

import json
import os
import sqlite3
import subprocess
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import AsyncIterator

from apscheduler.schedulers.background import BackgroundScheduler
from fastapi import Body, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .repository import (
    REQUIRED_INGEST_ANALYTICS_TABLES,
    add_budget_savings_account,
    classify_categories,
    compute_income_estimates,
    create_ledger_seed,
    delete_budget_override,
    get_ledger_seed,
    get_metadata_value,
    get_last_refresh,
    hide_budget_category,
    latest_budget_month,
    list_ledger_seeds,
    missing_ingest_analytics_tables,
    read_all_asset_accounts,
    read_annual_income_by_category,
    read_annual_income_totals,
    read_annual_spending_actuals,
    read_budget_overrides,
    read_budget_savings_accounts,
    read_budgets,
    read_category_type_overrides,
    read_hidden_categories,
    read_income,
    read_income_drilldown,
    read_monthly_cashflow,
    read_net_worth,
    read_spending,
    read_spending_drilldown,
    remove_budget_savings_account,
    remove_category_type_override,
    set_category_type_override,
    set_ledger_seed_status,
    unhide_budget_category,
    upsert_budget_override,
    upsert_metadata_value,
)
from .settings import (
    budget_config_path,
    db_path,
    ingest_root,
    periodic_refresh_enabled,
    periodic_refresh_minutes,
    refresh_command,
    refresh_workdir,
)

def _resolve_category_type_overrides() -> dict[str, str]:
    result: dict[str, str] = {}
    path = budget_config_path()
    if path and path.exists():
        cfg = json.loads(path.read_text())
        for cat in cfg.get("fixed_categories", []):
            result[cat] = "fixed"
        for cat in cfg.get("non_monthly_fixed_categories", []):
            result[cat] = "non_monthly_fixed"
    db_overrides = read_category_type_overrides(db_path())
    result.update(db_overrides)
    return result


_scheduler: BackgroundScheduler | None = None

INGEST_SCHEMA_NOT_READY_CODE = "INGEST_SCHEMA_NOT_READY"
INGEST_SETUP_HINT = (
    "Run `npm run setup`, then set `BEANCOUNT_LEDGER_ENTRY` and run "
    "`cd services/ingest && .venv/bin/python -m ingest.cli refresh`."
)

NET_WORTH_TABLES = ("net_worth_daily",)
SPENDING_TABLES = ("spending_monthly",)
SPENDING_DRILLDOWN_TABLES = ("spending_monthly", "spending_postings")
INCOME_TABLES = ("income_monthly",)
INCOME_DRILLDOWN_TABLES = ("income_monthly", "income_postings")
CASHFLOW_TABLES = ("income_monthly", "spending_monthly")
BUDGET_TABLES = ("budget_suggestions",)
BUDGET_SPREADSHEET_TABLES = ("spending_monthly", "income_monthly")


@asynccontextmanager
async def _lifespan(_app: FastAPI) -> AsyncIterator[None]:
    global _scheduler
    if periodic_refresh_enabled():
        _scheduler = BackgroundScheduler(timezone="UTC")
        _scheduler.add_job(run_refresh_job, "interval", minutes=periodic_refresh_minutes())
        _scheduler.start()
    try:
        yield
    finally:
        if _scheduler:
            _scheduler.shutdown(wait=False)
            _scheduler = None


app = FastAPI(title="Beancount Companion API", version="0.1.0", lifespan=_lifespan)


class IngestSchemaNotReadyError(Exception):
    def __init__(self, missing_tables: list[str]) -> None:
        self.missing_tables = missing_tables
        super().__init__("Ingest analytics schema is not ready")


def _ingest_schema_detail(missing_tables: list[str]) -> str:
    if missing_tables:
        return (
            "Ingest analytics schema is not ready. "
            f"Missing tables: {', '.join(missing_tables)}. {INGEST_SETUP_HINT}"
        )
    return f"Ingest analytics schema is not ready. {INGEST_SETUP_HINT}"


def _ingest_schema_payload(missing_tables: list[str]) -> dict:
    return {
        "detail": _ingest_schema_detail(missing_tables),
        "code": INGEST_SCHEMA_NOT_READY_CODE,
        "missing_tables": missing_tables,
    }


def _extract_missing_table_name(error_text: str) -> str | None:
    marker = "no such table:"
    lower = error_text.lower()
    if marker not in lower:
        return None
    suffix = error_text[lower.index(marker) + len(marker) :].strip()
    if not suffix:
        return None
    name = suffix.split()[0].strip("\"'`[]")
    return name or None


def _require_ingest_analytics_schema(required_tables: tuple[str, ...]) -> None:
    missing = missing_ingest_analytics_tables(db_path(), required_tables=required_tables)
    if missing:
        raise IngestSchemaNotReadyError(missing)


app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:19006",
        "http://127.0.0.1:19006",
        "http://localhost:8081",
        "http://127.0.0.1:8081",
    ],
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(IngestSchemaNotReadyError)
def handle_ingest_schema_not_ready(
    _request: Request,
    exc: IngestSchemaNotReadyError,
) -> JSONResponse:
    return JSONResponse(status_code=503, content=_ingest_schema_payload(exc.missing_tables))


@app.exception_handler(sqlite3.OperationalError)
def handle_sqlite_operational_error(
    _request: Request,
    exc: sqlite3.OperationalError,
) -> JSONResponse:
    message = str(exc)
    if "no such table:" in message.lower():
        missing = missing_ingest_analytics_tables(db_path(), required_tables=REQUIRED_INGEST_ANALYTICS_TABLES)
        missing_table_name = _extract_missing_table_name(message)
        if missing_table_name and missing_table_name not in missing:
            missing.append(missing_table_name)
        return JSONResponse(status_code=503, content=_ingest_schema_payload(sorted(set(missing))))
    return JSONResponse(status_code=500, content={"detail": "Internal Server Error"})


def _run_refresh_subprocess(extra_env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    if extra_env:
        env.update(extra_env)

    runtime_ingest_root = ingest_root()
    existing_python_path = env.get("PYTHONPATH", "")
    if runtime_ingest_root:
        env["PYTHONPATH"] = (
            f"{runtime_ingest_root}{os.pathsep}{existing_python_path}"
            if existing_python_path
            else str(runtime_ingest_root)
        )

    return subprocess.run(
        refresh_command(),
        cwd=str(refresh_workdir()),
        env=env,
        check=False,
        capture_output=True,
        text=True,
    )


def run_refresh_job() -> None:
    _run_refresh_subprocess()


def _seed_to_dict(seed: object) -> dict:
    return {
        "seed_id": getattr(seed, "seed_id"),
        "source_type": getattr(seed, "source_type"),
        "source_ref": getattr(seed, "source_ref"),
        "entry_file": getattr(seed, "entry_file"),
        "base_currency": getattr(seed, "base_currency"),
        "status": getattr(seed, "status"),
        "last_error": getattr(seed, "last_error"),
        "created_at": getattr(seed, "created_at"),
        "updated_at": getattr(seed, "updated_at"),
        "last_refresh_utc": getattr(seed, "last_refresh_utc"),
    }


def _validate_seed_payload(payload: dict) -> dict:
    if not isinstance(payload, dict):
        raise HTTPException(status_code=422, detail="payload must be an object")

    source_type = payload.get("source_type")
    if source_type not in {"local_path", "uploaded_bundle"}:
        raise HTTPException(status_code=422, detail="source_type must be local_path or uploaded_bundle")

    entry_file = payload.get("entry_file")
    if not isinstance(entry_file, str) or not entry_file.strip():
        raise HTTPException(status_code=422, detail="entry_file is required")
    entry_file = str(Path(entry_file).expanduser().resolve())

    if source_type == "local_path" and not Path(entry_file).is_file():
        raise HTTPException(status_code=422, detail=f"entry_file does not exist: {entry_file}")

    source_ref = payload.get("source_ref")
    if source_ref is not None and not isinstance(source_ref, str):
        raise HTTPException(status_code=422, detail="source_ref must be a string when provided")
    if source_ref is None and source_type == "local_path":
        source_ref = str(Path(entry_file).parent)

    base_currency = payload.get("base_currency", "CAD")
    if not isinstance(base_currency, str) or len(base_currency.strip()) < 3:
        raise HTTPException(status_code=422, detail="base_currency must be a 3-letter currency code")
    base_currency = base_currency.strip().upper()

    status = payload.get("status")
    if status is None:
        status = "ready" if source_type == "local_path" else "pending"
    if status not in {"pending", "ready", "active", "error"}:
        raise HTTPException(status_code=422, detail="status must be pending, ready, active, or error")

    return {
        "source_type": source_type,
        "source_ref": source_ref.strip() if isinstance(source_ref, str) else None,
        "entry_file": entry_file,
        "base_currency": base_currency,
        "status": status,
    }


def _validate_month_key(month: object) -> str:
    if not isinstance(month, str) or len(month) != 7:
        raise HTTPException(status_code=422, detail="Event month must use YYYY-MM format")
    year = month[0:4]
    mon = month[5:7]
    if month[4] != "-" or not year.isdigit() or not mon.isdigit():
        raise HTTPException(status_code=422, detail="Event month must use YYYY-MM format")
    month_number = int(mon)
    if month_number < 1 or month_number > 12:
        raise HTTPException(status_code=422, detail="Event month must use YYYY-MM format")
    return f"{int(year):04d}-{month_number:02d}"


@app.get("/health")
def health() -> dict:
    path = db_path()
    excluded_pair_links_count = get_metadata_value(path, "projection_excluded_pair_links_count")
    active_seed_id = get_metadata_value(path, "active_seed_id")
    missing_tables = missing_ingest_analytics_tables(path, required_tables=REQUIRED_INGEST_ANALYTICS_TABLES)
    schema_ready = len(missing_tables) == 0
    return {
        "ok": path.exists(),
        "db_path": str(path),
        "last_refresh_utc": get_last_refresh(path),
        "projection_excluded_pair_links_count": int(excluded_pair_links_count or "0"),
        "active_seed_id": active_seed_id,
        "schema_ready": schema_ready,
        "missing_tables": missing_tables,
        "setup_hint": None if schema_ready else INGEST_SETUP_HINT,
        "server_time_utc": datetime.now(UTC).isoformat(),
    }


@app.get("/v1/seeds")
def list_seeds() -> dict:
    seeds = list_ledger_seeds(db_path())
    return {"seeds": [_seed_to_dict(seed) for seed in seeds]}


@app.post("/v1/seeds")
def create_seed(payload: dict = Body(...)) -> dict:
    validated = _validate_seed_payload(payload)
    seed = create_ledger_seed(
        db_path(),
        seed_id=str(uuid.uuid4()),
        source_type=validated["source_type"],
        source_ref=validated["source_ref"],
        entry_file=validated["entry_file"],
        base_currency=validated["base_currency"],
        status=validated["status"],
    )
    return {"seed": _seed_to_dict(seed)}


@app.get("/v1/seeds/{seed_id}")
def get_seed(seed_id: str) -> dict:
    seed = get_ledger_seed(db_path(), seed_id)
    if not seed:
        raise HTTPException(status_code=404, detail=f"seed not found: {seed_id}")
    return {"seed": _seed_to_dict(seed)}


@app.post("/v1/seeds/{seed_id}/refresh")
def refresh_seed(seed_id: str) -> dict:
    seed = get_ledger_seed(db_path(), seed_id)
    if not seed:
        raise HTTPException(status_code=404, detail=f"seed not found: {seed_id}")

    set_ledger_seed_status(db_path(), seed_id, status="active", last_error=None)
    proc = _run_refresh_subprocess(
        {
            "BEANCOUNT_SOURCE_MODE": seed.source_type,
            "BEANCOUNT_LEDGER_ENTRY": seed.entry_file,
        }
    )

    refreshed_at = datetime.now(UTC).isoformat()
    if proc.returncode == 0:
        updated = set_ledger_seed_status(
            db_path(),
            seed_id,
            status="active",
            last_error=None,
            last_refresh_utc=refreshed_at,
        )
        upsert_metadata_value(db_path(), "active_seed_id", seed_id)
    else:
        error_text = proc.stderr[-4000:] if proc.stderr else proc.stdout[-4000:]
        updated = set_ledger_seed_status(
            db_path(),
            seed_id,
            status="error",
            last_error=error_text.strip() or "refresh failed",
        )

    return {
        "ok": proc.returncode == 0,
        "exit_code": proc.returncode,
        "seed": _seed_to_dict(updated) if updated else None,
        "stdout": proc.stdout[-4000:],
        "stderr": proc.stderr[-4000:],
    }


@app.get("/net-worth")
def net_worth(
    from_date: str | None = Query(default=None, alias="from"),
    to_date: str | None = Query(default=None, alias="to"),
    interval: str = Query(default="daily"),
) -> dict:
    _require_ingest_analytics_schema(NET_WORTH_TABLES)
    if interval != "daily":
        raise HTTPException(status_code=400, detail="Only interval=daily is currently supported")
    points = read_net_worth(db_path(), from_date, to_date)
    return {"points": [point.__dict__ for point in points]}


@app.get("/spending")
def spending(
    from_month: str | None = Query(default=None, alias="from"),
    to_month: str | None = Query(default=None, alias="to"),
    group_by: str = Query(default="category"),
) -> dict:
    _require_ingest_analytics_schema(SPENDING_TABLES)
    try:
        points = read_spending(db_path(), from_month, to_month, group_by=group_by)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"points": [point.__dict__ for point in points]}


@app.get("/spending/drilldown")
def spending_drilldown(
    month: str = Query(...),
    top: int = Query(default=5, ge=1, le=20),
) -> dict:
    _require_ingest_analytics_schema(SPENDING_DRILLDOWN_TABLES)
    categories = read_spending_drilldown(db_path(), month=month, top_n=top)
    return {
        "month": month,
        "categories": [
            {
                "category": category.category,
                "amount_cad": category.amount_cad,
                "top_transactions": [txn.__dict__ for txn in category.top_transactions],
                "transactions": [txn.__dict__ for txn in category.transactions],
            }
            for category in categories
        ],
    }


@app.get("/income")
def income(
    from_month: str | None = Query(default=None, alias="from"),
    to_month: str | None = Query(default=None, alias="to"),
    group_by: str = Query(default="category"),
) -> dict:
    _require_ingest_analytics_schema(INCOME_TABLES)
    try:
        points = read_income(db_path(), from_month, to_month, group_by=group_by)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"points": [point.__dict__ for point in points]}


@app.get("/income/drilldown")
def income_drilldown(
    month: str = Query(...),
    top: int = Query(default=5, ge=1, le=20),
) -> dict:
    _require_ingest_analytics_schema(INCOME_DRILLDOWN_TABLES)
    categories = read_income_drilldown(db_path(), month=month, top_n=top)
    return {
        "month": month,
        "categories": [
            {
                "category": category.category,
                "amount_cad": category.amount_cad,
                "top_transactions": [txn.__dict__ for txn in category.top_transactions],
                "transactions": [txn.__dict__ for txn in category.transactions],
            }
            for category in categories
        ],
    }


@app.get("/cashflow/monthly")
def cashflow_monthly(
    from_month: str | None = Query(default=None, alias="from"),
    to_month: str | None = Query(default=None, alias="to"),
) -> dict:
    _require_ingest_analytics_schema(CASHFLOW_TABLES)
    points = read_monthly_cashflow(db_path(), from_month=from_month, to_month=to_month)
    return {"points": [point.__dict__ for point in points]}


@app.get("/budgets/current")
def budgets_current(month: str | None = Query(default=None)) -> dict:
    _require_ingest_analytics_schema(BUDGET_TABLES)
    target_month = month or latest_budget_month(db_path())
    if not target_month:
        return {"month": None, "items": []}
    items = read_budgets(db_path(), target_month)
    return {"month": target_month, "items": [item.__dict__ for item in items]}


@app.post("/budgets/recalculate")
def budgets_recalculate() -> dict:
    proc = _run_refresh_subprocess()
    return {
        "ok": proc.returncode == 0,
        "exit_code": proc.returncode,
        "stdout": proc.stdout[-4000:],
        "stderr": proc.stderr[-4000:],
    }


@app.get("/budgets/spreadsheet")
def budgets_spreadsheet(year: str = Query(...)) -> dict:
    _require_ingest_analytics_schema(BUDGET_SPREADSHEET_TABLES)
    if len(year) != 4 or not year.isdigit():
        raise HTTPException(status_code=422, detail="year must be a 4-digit year string")

    type_overrides = _resolve_category_type_overrides()
    classifications = classify_categories(db_path(), 12, type_overrides)
    actuals_points = read_annual_spending_actuals(db_path(), year)
    overrides_list = read_budget_overrides(db_path(), year)
    income_totals = read_annual_income_totals(db_path(), year)
    income_by_category = read_annual_income_by_category(db_path(), year)
    income_estimates = compute_income_estimates(db_path())

    # Load budget config
    savings_accounts: list[str] = read_budget_savings_accounts(db_path())
    configured_fixed: list[str] = []
    configured_budgets: dict[str, float] = {}
    non_monthly_fixed_categories: list[str] = []
    budget_cfg_path = budget_config_path()
    if budget_cfg_path and budget_cfg_path.exists():
        cfg = json.loads(budget_cfg_path.read_text())
        configured_fixed = cfg.get("fixed_categories", [])
        configured_budgets = cfg.get("budgets_cad", {})
        non_monthly_fixed_categories = cfg.get("non_monthly_fixed_categories", [])

    # Build months list Jan-Dec for the year
    months = [f"{year}-{m:02d}" for m in range(1, 13)]

    # Build actuals index: category -> month -> amount
    actuals_index: dict[str, dict[str, float]] = {}
    for pt in actuals_points:
        cat_map = actuals_index.setdefault(pt.category, {})
        cat_map[pt.month] = pt.amount_cad

    # Build overrides index: category -> month -> amount
    overrides_index: dict[str, dict[str, float]] = {}
    for ov in overrides_list:
        cat_map = overrides_index.setdefault(ov.category, {})
        cat_map[ov.month] = ov.amount_cad

    categories_out = []
    seen_categories: set[str] = set()
    for cl in classifications:
        seen_categories.add(cl.category)
        actuals = actuals_index.get(cl.category, {})
        overrides = overrides_index.get(cl.category, {})
        budgets = {m: overrides.get(m, cl.recommended_cad) for m in months}
        categories_out.append({
            "category": cl.category,
            "category_type": cl.category_type,
            "cv": cl.cv,
            "recommended_cad": cl.recommended_cad,
            "actuals": actuals,
            "budgets": budgets,
            "overrides": overrides,
        })

    # Inject configured categories that have no spending history
    all_configured = set(configured_fixed) | set(non_monthly_fixed_categories) | set(configured_budgets.keys())
    for cat_name in sorted(all_configured - seen_categories - set(savings_accounts)):
        recommended = configured_budgets.get(cat_name, 0.0)
        cat_type = type_overrides.get(cat_name, "discretionary")
        overrides = overrides_index.get(cat_name, {})
        budgets = {m: overrides.get(m, recommended) for m in months}
        categories_out.append({
            "category": cat_name,
            "category_type": cat_type,
            "cv": 0.0,
            "recommended_cad": recommended,
            "actuals": actuals_index.get(cat_name, {}),
            "budgets": budgets,
            "overrides": overrides,
        })

    # Filter out hidden categories (savings use their own add/remove flow)
    hidden = read_hidden_categories(db_path())
    if hidden:
        categories_out = [c for c in categories_out if c["category"] not in hidden]

    # Append savings accounts from DB
    for scat in savings_accounts:
        overrides = overrides_index.get(scat, {})
        budgets = {m: overrides.get(m, 0.0) for m in months}
        categories_out.append({
            "category": scat,
            "category_type": "savings",
            "cv": 0.0,
            "recommended_cad": 0.0,
            "actuals": {},
            "budgets": budgets,
            "overrides": overrides,
        })

    # Build income budgets per month: override > estimate
    income_budgets_by_month: dict[str, dict[str, float]] = {}
    all_income_cats = set(income_estimates.keys())
    for month_cats in income_by_category.values():
        all_income_cats.update(month_cats.keys())
    for month in months:
        month_income_budgets: dict[str, float] = {}
        for icat in sorted(all_income_cats):
            override_val = overrides_index.get(icat, {}).get(month)
            if override_val is not None:
                month_income_budgets[icat] = override_val
            elif icat in income_estimates:
                month_income_budgets[icat] = round(income_estimates[icat], 2)
        income_budgets_by_month[month] = month_income_budgets

    # Compute summary per month (with unallocated using budgeted income)
    summary_by_month: dict[str, dict] = {}
    for month in months:
        fixed_cad = sum(
            cat["budgets"].get(month, 0.0)
            for cat in categories_out
            if cat["category_type"] == "fixed"
        )
        non_monthly_fixed_cad = sum(
            cat["budgets"].get(month, 0.0)
            for cat in categories_out
            if cat["category_type"] == "non_monthly_fixed"
        )
        discretionary_cad = sum(
            cat["budgets"].get(month, 0.0)
            for cat in categories_out
            if cat["category_type"] == "discretionary"
        )
        savings_budget_cad = sum(
            cat["budgets"].get(month, 0.0)
            for cat in categories_out
            if cat["category_type"] == "savings"
        )
        budgeted_income_cad = sum(income_budgets_by_month.get(month, {}).values())
        actual_income_cad = income_totals.get(month, 0.0)
        unallocated_cad = budgeted_income_cad - fixed_cad - non_monthly_fixed_cad - savings_budget_cad - discretionary_cad
        savings_rate = (savings_budget_cad / budgeted_income_cad) if budgeted_income_cad > 0 else None
        summary_by_month[month] = {
            "fixed_cad": round(fixed_cad, 2),
            "non_monthly_fixed_cad": round(non_monthly_fixed_cad, 2),
            "discretionary_cad": round(discretionary_cad, 2),
            "savings_cad": round(savings_budget_cad, 2),
            "savings_rate": round(savings_rate, 4) if savings_rate is not None else None,
            "unallocated_cad": round(unallocated_cad, 2),
        }

    return {
        "year": year,
        "months": months,
        "categories": categories_out,
        "income_by_month": income_totals,
        "income_categories_by_month": income_by_category,
        "income_budgets_by_month": income_budgets_by_month,
        "income_estimates": {cat: round(amt, 2) for cat, amt in income_estimates.items()},
        "summary_by_month": summary_by_month,
    }


@app.put("/budgets/overrides/{month}/{category}")
def put_budget_override(month: str, category: str, payload: dict = Body(...)) -> dict:
    _validate_month_key(month)
    amount_cad = payload.get("amount_cad")
    if not isinstance(amount_cad, (int, float)):
        raise HTTPException(status_code=422, detail="amount_cad must be numeric")
    override = upsert_budget_override(db_path(), month, category, float(amount_cad))
    return {"override": override.__dict__}


@app.delete("/budgets/overrides/{month}/{category}")
def delete_budget_override_endpoint(month: str, category: str) -> dict:
    deleted = delete_budget_override(db_path(), month, category)
    if not deleted:
        raise HTTPException(status_code=404, detail="Override not found")
    return {"ok": True}


@app.get("/budgets/classifications")
def budgets_classifications(lookback_months: int = Query(default=12, ge=1, le=36)) -> dict:
    _require_ingest_analytics_schema(BUDGET_SPREADSHEET_TABLES)
    type_overrides = _resolve_category_type_overrides()
    classifications = classify_categories(db_path(), lookback_months, type_overrides)
    return {"categories": [c.__dict__ for c in classifications]}


@app.get("/budgets/savings-accounts")
def budgets_savings_accounts() -> dict:
    selected = read_budget_savings_accounts(db_path())
    available = read_all_asset_accounts(db_path())
    return {"selected": selected, "available": available}


@app.post("/budgets/savings-accounts")
def budgets_add_savings_account(body: dict = Body(...)) -> dict:
    account = body.get("account", "")
    if not account:
        raise HTTPException(status_code=400, detail="account is required")
    add_budget_savings_account(db_path(), account)
    return {"ok": True}


@app.delete("/budgets/savings-accounts/{account:path}")
def budgets_remove_savings_account(account: str) -> dict:
    removed = remove_budget_savings_account(db_path(), account)
    if not removed:
        raise HTTPException(status_code=404, detail="Account not found")
    return {"ok": True}


@app.put("/budgets/hidden-categories/{category:path}")
def budgets_hide_category(category: str) -> dict:
    newly_hidden = hide_budget_category(db_path(), category)
    return {"ok": True, "newly_hidden": newly_hidden}


@app.delete("/budgets/hidden-categories/{category:path}")
def budgets_unhide_category(category: str) -> dict:
    removed = unhide_budget_category(db_path(), category)
    if not removed:
        raise HTTPException(status_code=404, detail="Category not found in hidden list")
    return {"ok": True}


@app.get("/budgets/category-types")
def budgets_category_types() -> dict:
    _require_ingest_analytics_schema(BUDGET_SPREADSHEET_TABLES)
    type_overrides = _resolve_category_type_overrides()
    db_overrides = read_category_type_overrides(db_path())
    config_types: dict[str, str] = {}
    path = budget_config_path()
    if path and path.exists():
        cfg = json.loads(path.read_text())
        for cat in cfg.get("fixed_categories", []):
            config_types[cat] = "fixed"
        for cat in cfg.get("non_monthly_fixed_categories", []):
            config_types[cat] = "non_monthly_fixed"
    classifications = classify_categories(db_path(), 12, type_overrides)
    hidden = read_hidden_categories(db_path())

    categories = []
    for cl in classifications:
        if cl.category in db_overrides:
            source = "user"
        elif cl.category in config_types:
            source = "config"
        else:
            source = "auto"
        categories.append({
            "category": cl.category,
            "category_type": cl.category_type,
            "cv": round(cl.cv, 4),
            "mean_cad": round(cl.mean_cad, 2),
            "source": source,
            "hidden": cl.category in hidden,
        })

    categories.sort(key=lambda c: (c["cv"], -c["mean_cad"]))
    return {"categories": categories}


VALID_CATEGORY_TYPES = {"fixed", "non_monthly_fixed", "discretionary"}


@app.put("/budgets/category-types/{category:path}")
def budgets_set_category_type(category: str, payload: dict = Body(...)) -> dict:
    category_type = payload.get("category_type")
    if not isinstance(category_type, str) or category_type not in VALID_CATEGORY_TYPES:
        raise HTTPException(status_code=422, detail="category_type must be one of: fixed, non_monthly_fixed, discretionary")
    set_category_type_override(db_path(), category, category_type)
    return {"ok": True, "category": category, "category_type": category_type}


@app.get("/budgets/category-sources")
def budgets_category_sources() -> dict:
    sources: dict[str, str] = {}
    path = budget_config_path()
    if path and path.exists():
        cfg = json.loads(path.read_text())
        for rule_list in ("expense_rules", "income_rules", "liability_payment_rules"):
            for rule in cfg.get(rule_list, []):
                cat = rule.get("category")
                regex = rule.get("account_regex")
                if cat and regex and cat not in sources:
                    sources[cat] = regex

    # Fill in fallback patterns for categories not covered by rules
    db = db_path()
    try:
        conn = sqlite3.connect(str(db))
        try:
            for table, prefix in [("spending_monthly", "Expenses"), ("income_monthly", "Income")]:
                try:
                    rows = conn.execute(f"SELECT DISTINCT category FROM {table}").fetchall()
                    for (cat,) in rows:
                        if cat not in sources:
                            sources[cat] = f"{prefix}:{cat}"
                except sqlite3.OperationalError:
                    pass
        finally:
            conn.close()
    except Exception:
        pass

    return {"sources": sources}


@app.delete("/budgets/category-types/{category:path}")
def budgets_remove_category_type(category: str) -> dict:
    removed = remove_category_type_override(db_path(), category)
    if not removed:
        raise HTTPException(status_code=404, detail="Override not found")
    return {"ok": True}
