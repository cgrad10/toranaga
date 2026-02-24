from __future__ import annotations

import os
import subprocess
import uuid
from datetime import UTC, datetime
from pathlib import Path

from apscheduler.schedulers.background import BackgroundScheduler
from fastapi import Body, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from .forecast_v2 import build_forecast_v2_compare, build_forecast_v2_projection
from .repository import (
    bootstrap_forecast_v2_settings,
    create_ledger_seed,
    get_ledger_seed,
    get_metadata_value,
    get_last_refresh,
    latest_budget_month,
    list_ledger_seeds,
    read_forecast_v2_settings,
    read_budgets,
    read_forecast,
    read_income,
    read_income_drilldown,
    read_latest_forecast_run,
    read_monthly_cashflow,
    read_net_worth,
    read_spending,
    read_spending_drilldown,
    set_ledger_seed_status,
    upsert_metadata_value,
    write_forecast_v2_settings,
)
from .settings import (
    db_path,
    forecast_config_path,
    ingest_root,
    periodic_refresh_enabled,
    periodic_refresh_minutes,
    refresh_command,
    refresh_workdir,
)

app = FastAPI(title="Beancount Companion API", version="0.1.0")
_scheduler: BackgroundScheduler | None = None

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:19006",
        "http://127.0.0.1:19006",
        "http://localhost:8081",
        "http://127.0.0.1:8081",
    ],
    allow_origin_regex=r"^https?://(localhost|127\\.0\\.0\\.1)(:\\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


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


def _scenario_to_dict(item: dict | object) -> dict:
    if isinstance(item, dict):
        return item
    return {
        "scenario_key": getattr(item, "scenario_key"),
        "income_multiplier": getattr(item, "income_multiplier"),
        "expense_multiplier": getattr(item, "expense_multiplier"),
        "investing_multiplier": getattr(item, "investing_multiplier"),
        "updated_at": getattr(item, "updated_at"),
    }


def _event_to_dict(item: dict | object) -> dict:
    if isinstance(item, dict):
        return item
    return {
        "id": getattr(item, "id"),
        "month": getattr(item, "month"),
        "event_type": getattr(item, "event_type"),
        "amount_cad": getattr(item, "amount_cad"),
        "label": getattr(item, "label"),
        "is_enabled": getattr(item, "is_enabled"),
        "updated_at": getattr(item, "updated_at"),
    }


def _settings_to_dict(settings: object) -> dict:
    scenarios = [_scenario_to_dict(item) for item in getattr(settings, "scenarios")]
    events = [_event_to_dict(item) for item in getattr(settings, "events")]
    return {
        "base_currency": getattr(settings, "base_currency"),
        "default_horizon_months": getattr(settings, "default_horizon_months"),
        "starting_cash_mode": getattr(settings, "starting_cash_mode"),
        "starting_cash_fixed_cad": getattr(settings, "starting_cash_fixed_cad"),
        "starting_cash_account_regex": getattr(settings, "starting_cash_account_regex"),
        "income_growth_annual_pct": getattr(settings, "income_growth_annual_pct"),
        "expense_growth_annual_pct": getattr(settings, "expense_growth_annual_pct"),
        "monthly_investing_cad": getattr(settings, "monthly_investing_cad"),
        "calibration_lookback_months": getattr(settings, "calibration_lookback_months"),
        "calibration_min_activity_cad": getattr(settings, "calibration_min_activity_cad"),
        "updated_at": getattr(settings, "updated_at"),
        "scenarios": scenarios,
        "events": events,
    }


def _metrics_to_dict(metrics: object) -> dict:
    return {
        "mae_cad": getattr(metrics, "mae_cad"),
        "mape_pct": getattr(metrics, "mape_pct"),
        "bias_cad": getattr(metrics, "bias_cad"),
        "sample_months": getattr(metrics, "sample_months"),
    }


def _projection_to_dict(projection: object) -> dict:
    return {
        "scenario_key": getattr(projection, "scenario_key"),
        "months": getattr(projection, "months"),
        "generated_at": getattr(projection, "generated_at"),
        "starting_cash_cad": getattr(projection, "starting_cash_cad"),
        "runway_month": getattr(projection, "runway_month"),
        "training_months_used": getattr(projection, "training_months_used"),
        "training_months_dropped_low_activity": getattr(projection, "training_months_dropped_low_activity"),
        "training_window_start_month": getattr(projection, "training_window_start_month"),
        "training_window_end_month": getattr(projection, "training_window_end_month"),
        "backtest_metrics": _metrics_to_dict(getattr(projection, "backtest_metrics")),
        "points": [point.__dict__ for point in getattr(projection, "points")],
    }


def _compare_to_dict(compare: object) -> dict:
    scenarios = []
    for row in getattr(compare, "scenarios"):
        scenarios.append(
            {
                "scenario_key": getattr(row, "scenario_key"),
                "ending_cash_cad": getattr(row, "ending_cash_cad"),
                "runway_month": getattr(row, "runway_month"),
                "total_income_cad": getattr(row, "total_income_cad"),
                "total_expenses_cad": getattr(row, "total_expenses_cad"),
                "total_investing_cad": getattr(row, "total_investing_cad"),
                "net_total_cad": getattr(row, "net_total_cad"),
                "backtest_metrics": _metrics_to_dict(getattr(row, "backtest_metrics")),
            }
        )
    return {
        "months": getattr(compare, "months"),
        "generated_at": getattr(compare, "generated_at"),
        "scenarios": scenarios,
    }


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


def _validate_forecast_settings_payload(payload: dict) -> dict:
    allowed_modes = {"fixed", "from_accounts"}
    allowed_scenarios = ("base", "conservative", "optimistic")
    allowed_event_types = {"income", "expense", "investing"}

    starting_cash_mode = payload.get("starting_cash_mode")
    if starting_cash_mode not in allowed_modes:
        raise HTTPException(status_code=422, detail="starting_cash_mode must be fixed or from_accounts")

    default_horizon = payload.get("default_horizon_months")
    if not isinstance(default_horizon, int) or default_horizon < 1 or default_horizon > 24:
        raise HTTPException(status_code=422, detail="default_horizon_months must be an integer between 1 and 24")

    base_currency = payload.get("base_currency")
    if not isinstance(base_currency, str) or len(base_currency.strip()) < 3:
        raise HTTPException(status_code=422, detail="base_currency must be a 3-letter currency code")

    starting_cash_regex = payload.get("starting_cash_account_regex")
    if not isinstance(starting_cash_regex, str):
        raise HTTPException(status_code=422, detail="starting_cash_account_regex must be a string")

    float_fields = [
        "starting_cash_fixed_cad",
        "income_growth_annual_pct",
        "expense_growth_annual_pct",
        "monthly_investing_cad",
        "calibration_min_activity_cad",
    ]
    float_values: dict[str, float] = {}
    for field in float_fields:
        raw = payload.get(field)
        if raw is None and field == "calibration_min_activity_cad":
            float_values[field] = 1000.0
            continue
        if not isinstance(raw, (int, float)):
            raise HTTPException(status_code=422, detail=f"{field} must be numeric")
        float_values[field] = float(raw)
    if float_values["calibration_min_activity_cad"] < 0:
        raise HTTPException(status_code=422, detail="calibration_min_activity_cad must be >= 0")

    calibration_lookback = payload.get("calibration_lookback_months", 12)
    if not isinstance(calibration_lookback, int) or calibration_lookback < 1 or calibration_lookback > 24:
        raise HTTPException(status_code=422, detail="calibration_lookback_months must be an integer between 1 and 24")

    scenarios_raw = payload.get("scenarios")
    if not isinstance(scenarios_raw, list):
        raise HTTPException(status_code=422, detail="scenarios must be an array")

    scenarios_by_key: dict[str, dict] = {}
    for item in scenarios_raw:
        if not isinstance(item, dict):
            raise HTTPException(status_code=422, detail="scenario entries must be objects")
        key = item.get("scenario_key")
        if key not in allowed_scenarios:
            raise HTTPException(status_code=422, detail="scenario_key must be base, conservative, or optimistic")
        income_multiplier = item.get("income_multiplier")
        expense_multiplier = item.get("expense_multiplier")
        investing_multiplier = item.get("investing_multiplier")
        for value, name in (
            (income_multiplier, "income_multiplier"),
            (expense_multiplier, "expense_multiplier"),
            (investing_multiplier, "investing_multiplier"),
        ):
            if not isinstance(value, (int, float)) or float(value) <= 0:
                raise HTTPException(status_code=422, detail=f"{name} must be > 0")
        scenarios_by_key[key] = {
            "scenario_key": key,
            "income_multiplier": float(income_multiplier),
            "expense_multiplier": float(expense_multiplier),
            "investing_multiplier": float(investing_multiplier),
        }
    for key in allowed_scenarios:
        if key not in scenarios_by_key:
            raise HTTPException(status_code=422, detail=f"Missing required scenario '{key}'")

    events_raw = payload.get("events", [])
    if not isinstance(events_raw, list):
        raise HTTPException(status_code=422, detail="events must be an array")
    events: list[dict] = []
    for item in events_raw:
        if not isinstance(item, dict):
            raise HTTPException(status_code=422, detail="event entries must be objects")
        event_type = item.get("event_type")
        if event_type not in allowed_event_types:
            raise HTTPException(status_code=422, detail="event_type must be income, expense, or investing")
        amount_cad = item.get("amount_cad")
        if not isinstance(amount_cad, (int, float)):
            raise HTTPException(status_code=422, detail="event amount_cad must be numeric")
        label = item.get("label")
        if not isinstance(label, str) or not label.strip():
            raise HTTPException(status_code=422, detail="event label is required")
        event = {
            "month": _validate_month_key(item.get("month")),
            "event_type": event_type,
            "amount_cad": float(amount_cad),
            "label": label.strip(),
            "is_enabled": bool(item.get("is_enabled", True)),
        }
        event_id = item.get("id")
        if isinstance(event_id, int) and event_id > 0:
            event["id"] = event_id
        events.append(event)

    return {
        "base_currency": base_currency.strip().upper(),
        "default_horizon_months": default_horizon,
        "starting_cash_mode": starting_cash_mode,
        "starting_cash_fixed_cad": float_values["starting_cash_fixed_cad"],
        "starting_cash_account_regex": starting_cash_regex.strip(),
        "income_growth_annual_pct": float_values["income_growth_annual_pct"],
        "expense_growth_annual_pct": float_values["expense_growth_annual_pct"],
        "monthly_investing_cad": float_values["monthly_investing_cad"],
        "calibration_lookback_months": calibration_lookback,
        "calibration_min_activity_cad": float_values["calibration_min_activity_cad"],
        "scenarios": [scenarios_by_key[key] for key in allowed_scenarios],
        "events": events,
    }


@app.on_event("startup")
def startup() -> None:
    global _scheduler
    bootstrap_forecast_v2_settings(db_path(), forecast_config_path())
    if periodic_refresh_enabled():
        _scheduler = BackgroundScheduler(timezone="UTC")
        _scheduler.add_job(run_refresh_job, "interval", minutes=periodic_refresh_minutes())
        _scheduler.start()


@app.on_event("shutdown")
def shutdown() -> None:
    global _scheduler
    if _scheduler:
        _scheduler.shutdown(wait=False)
        _scheduler = None


@app.get("/health")
def health() -> dict:
    path = db_path()
    excluded_pair_links_count = get_metadata_value(path, "projection_excluded_pair_links_count")
    active_seed_id = get_metadata_value(path, "active_seed_id")
    return {
        "ok": path.exists(),
        "db_path": str(path),
        "last_refresh_utc": get_last_refresh(path),
        "projection_excluded_pair_links_count": int(excluded_pair_links_count or "0"),
        "active_seed_id": active_seed_id,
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
    points = read_monthly_cashflow(db_path(), from_month=from_month, to_month=to_month)
    return {"points": [point.__dict__ for point in points]}


@app.get("/budgets/current")
def budgets_current(month: str | None = Query(default=None)) -> dict:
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


@app.get("/forecast/spending")
def forecast_spending(months: int = Query(default=6, ge=1, le=24)) -> dict:
    points = read_forecast(db_path(), months)
    run = read_latest_forecast_run(db_path())
    return {
        "points": [point.__dict__ for point in points],
        "assumptions": run["assumptions"] if run else None,
        "model_version": run["model_version"] if run else None,
        "generated_at": run["generated_at"] if run else None,
    }


@app.get("/forecast/v2/settings")
def forecast_v2_settings() -> dict:
    bootstrap_forecast_v2_settings(db_path(), forecast_config_path())
    settings = read_forecast_v2_settings(db_path())
    return {"settings": _settings_to_dict(settings)}


@app.put("/forecast/v2/settings")
def forecast_v2_update_settings(payload: dict = Body(...)) -> dict:
    bootstrap_forecast_v2_settings(db_path(), forecast_config_path())
    validated = _validate_forecast_settings_payload(payload)
    saved = write_forecast_v2_settings(db_path(), **validated)
    return {"settings": _settings_to_dict(saved)}


@app.get("/forecast/v2/projection")
def forecast_v2_projection(
    scenario: str = Query(default="base"),
    months: int | None = Query(default=None, ge=1, le=24),
) -> dict:
    bootstrap_forecast_v2_settings(db_path(), forecast_config_path())
    try:
        projection = build_forecast_v2_projection(db_path(), scenario_key=scenario, months=months)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return _projection_to_dict(projection)


@app.get("/forecast/v2/projection/compare")
def forecast_v2_projection_compare(
    months: int | None = Query(default=None, ge=1, le=24),
) -> dict:
    bootstrap_forecast_v2_settings(db_path(), forecast_config_path())
    compare = build_forecast_v2_compare(db_path(), months=months)
    return _compare_to_dict(compare)
