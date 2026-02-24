from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from .repository import (
    ForecastHistoryPoint,
    ForecastV2Scenario,
    ForecastV2Settings,
    read_accounts_cash_balance,
    read_forecast_history,
    read_forecast_v2_settings,
    read_latest_net_worth_value,
    write_forecast_v2_run,
)


@dataclass(frozen=True)
class ForecastV2BacktestMetrics:
    mae_cad: float
    mape_pct: float
    bias_cad: float
    sample_months: int


@dataclass(frozen=True)
class ForecastV2ProjectionPoint:
    month: str
    income_cad: float
    expenses_cad: float
    investing_cad: float
    net_cad: float
    starting_cash_cad: float
    ending_cash_cad: float
    lower_ending_cash_cad: float
    upper_ending_cash_cad: float


@dataclass(frozen=True)
class ForecastV2ProjectionResponse:
    scenario_key: str
    months: int
    generated_at: str
    starting_cash_cad: float
    runway_month: str | None
    training_months_used: int
    training_months_dropped_low_activity: int
    training_window_start_month: str | None
    training_window_end_month: str | None
    backtest_metrics: ForecastV2BacktestMetrics
    points: list[ForecastV2ProjectionPoint]


@dataclass(frozen=True)
class ForecastV2ScenarioSummary:
    scenario_key: str
    ending_cash_cad: float
    runway_month: str | None
    total_income_cad: float
    total_expenses_cad: float
    total_investing_cad: float
    net_total_cad: float
    backtest_metrics: ForecastV2BacktestMetrics


@dataclass(frozen=True)
class ForecastV2CompareResponse:
    months: int
    generated_at: str
    scenarios: list[ForecastV2ScenarioSummary]


@dataclass(frozen=True)
class _CalibratedSeries:
    baseline: float
    trend: float
    sigma: float
    seasonal_factors: dict[int, float]


@dataclass(frozen=True)
class _TrainingWindow:
    points: list[ForecastHistoryPoint]
    dropped_low_activity: int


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


def _month_of_year(month: str) -> int:
    return int(month.split("-")[1])


def _clamp(value: float, lower: float, upper: float) -> float:
    return max(lower, min(upper, value))


def _mean(values: list[float]) -> float:
    if not values:
        return 0.0
    return sum(values) / len(values)


def _weighted_mean(values: list[float]) -> float:
    if not values:
        return 0.0
    weights = [index + 1 for index in range(len(values))]
    weighted = sum(value * weight for value, weight in zip(values, weights, strict=False))
    return weighted / sum(weights)


def _median(values: list[float]) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    mid = len(ordered) // 2
    if len(ordered) % 2 == 1:
        return ordered[mid]
    return (ordered[mid - 1] + ordered[mid]) / 2


def _stddev(values: list[float]) -> float:
    if len(values) < 2:
        return 0.0
    avg = _mean(values)
    variance = sum((value - avg) ** 2 for value in values) / len(values)
    return math.sqrt(variance)


def _annual_to_monthly_growth(annual_pct: float) -> float:
    annual_ratio = annual_pct / 100.0
    if annual_ratio <= -0.9999:
        return -0.99
    return (1.0 + annual_ratio) ** (1.0 / 12.0) - 1.0


def _calibrate(points: list[tuple[str, float]], lookback_months: int = 12) -> _CalibratedSeries:
    if not points:
        return _CalibratedSeries(baseline=0.0, trend=0.0, sigma=0.0, seasonal_factors={})

    window = points[-max(3, lookback_months) :]
    months = [month for month, _ in window]
    values = [value for _, value in window]

    baseline = _weighted_mean(values)
    if baseline <= 0:
        non_zero = [value for value in values if value > 0]
        baseline = _mean(non_zero) if non_zero else 0.0

    deltas = [values[index] - values[index - 1] for index in range(1, len(values))]
    trend = _median(deltas[-6:]) if deltas else 0.0
    max_trend = max(0.0, baseline * 0.15)
    if max_trend > 0:
        trend = _clamp(trend, -max_trend, max_trend)

    sigma = _stddev(values)
    if sigma == 0 and baseline > 0:
        sigma = baseline * 0.15

    seasonal_factors: dict[int, float] = {}
    for month_number in range(1, 13):
        month_values = [
            value
            for month, value in zip(months, values, strict=False)
            if _month_of_year(month) == month_number and value > 0
        ]
        if len(month_values) >= 2 and baseline > 0:
            factor = _mean(month_values) / baseline
            seasonal_factors[month_number] = _clamp(factor, 0.8, 1.2)

    return _CalibratedSeries(
        baseline=baseline,
        trend=trend,
        sigma=sigma,
        seasonal_factors=seasonal_factors,
    )


def _predict_component(
    model: _CalibratedSeries,
    *,
    month: str,
    step: int,
    annual_growth_pct: float,
    multiplier: float,
) -> float:
    seasonal_factor = model.seasonal_factors.get(_month_of_year(month), 1.0)
    base = max(0.0, model.baseline * seasonal_factor + model.trend * step)
    monthly_growth = _annual_to_monthly_growth(annual_growth_pct)
    grown = base * ((1.0 + monthly_growth) ** step)
    return max(0.0, grown * multiplier)


def _series_spread(model: _CalibratedSeries) -> float:
    return max(model.sigma * 0.8, model.baseline * 0.1)


def _scenario(settings: ForecastV2Settings, scenario_key: str) -> ForecastV2Scenario:
    scenario = next((row for row in settings.scenarios if row.scenario_key == scenario_key), None)
    if not scenario:
        raise ValueError(f"Unknown scenario '{scenario_key}'")
    return scenario


def _starting_cash(db_file: Path, settings: ForecastV2Settings) -> float:
    if settings.starting_cash_mode == "from_accounts":
        from_accounts = read_accounts_cash_balance(db_file, settings.starting_cash_account_regex)
        if from_accounts is not None:
            return from_accounts
    net_worth = read_latest_net_worth_value(db_file)
    if net_worth is not None:
        return net_worth
    return settings.starting_cash_fixed_cad


def _events_index(settings: ForecastV2Settings) -> dict[tuple[str, str], float]:
    out: dict[tuple[str, str], float] = {}
    for event in settings.events:
        if not event.is_enabled:
            continue
        key = (event.month, event.event_type)
        out[key] = out.get(key, 0.0) + event.amount_cad
    return out


def _is_low_activity_month(point: ForecastHistoryPoint, min_activity_cad: float) -> bool:
    return point.income_cad < min_activity_cad and point.expenses_cad < min_activity_cad


def _select_training_history(
    history: list[ForecastHistoryPoint],
    *,
    lookback_months: int,
    min_activity_cad: float,
) -> _TrainingWindow:
    if not history:
        return _TrainingWindow(points=[], dropped_low_activity=0)

    lookback = max(1, min(24, int(lookback_months)))
    min_activity = max(0.0, float(min_activity_cad))
    filtered = [point for point in history if not _is_low_activity_month(point, min_activity)]
    dropped_low_activity = len(history) - len(filtered)

    selected = filtered[-lookback:]
    if selected:
        return _TrainingWindow(points=selected, dropped_low_activity=dropped_low_activity)

    # Fallback 1: ignore low-activity filter but keep lookback.
    selected = history[-lookback:]
    if selected:
        return _TrainingWindow(points=selected, dropped_low_activity=dropped_low_activity)

    # Fallback 2: defensive fallback to any completed history.
    return _TrainingWindow(points=history, dropped_low_activity=dropped_low_activity)


def _backtest(
    training_history: list[ForecastHistoryPoint],
    settings: ForecastV2Settings,
    scenario: ForecastV2Scenario,
) -> ForecastV2BacktestMetrics:
    min_train_months = 6
    if len(training_history) <= min_train_months:
        return ForecastV2BacktestMetrics(mae_cad=0.0, mape_pct=0.0, bias_cad=0.0, sample_months=0)

    errors: list[float] = []
    abs_pct: list[float] = []
    investing = settings.monthly_investing_cad * scenario.investing_multiplier

    for index in range(min_train_months, len(training_history)):
        train = training_history[:index]
        target = training_history[index]
        income_model = _calibrate([(row.month, row.income_cad) for row in train])
        expenses_model = _calibrate([(row.month, row.expenses_cad) for row in train])

        predicted_income = _predict_component(
            income_model,
            month=target.month,
            step=1,
            annual_growth_pct=settings.income_growth_annual_pct,
            multiplier=scenario.income_multiplier,
        )
        predicted_expenses = _predict_component(
            expenses_model,
            month=target.month,
            step=1,
            annual_growth_pct=settings.expense_growth_annual_pct,
            multiplier=scenario.expense_multiplier,
        )
        predicted_net = predicted_income - predicted_expenses - investing
        actual_net = target.income_cad - target.expenses_cad - investing
        error = predicted_net - actual_net
        errors.append(error)
        if abs(actual_net) > 1e-6:
            abs_pct.append(abs(error) / abs(actual_net))

    if not errors:
        return ForecastV2BacktestMetrics(mae_cad=0.0, mape_pct=0.0, bias_cad=0.0, sample_months=0)

    mae = _mean([abs(value) for value in errors])
    mape = _mean(abs_pct) * 100 if abs_pct else 0.0
    bias = _mean(errors)
    return ForecastV2BacktestMetrics(
        mae_cad=round(mae, 2),
        mape_pct=round(mape, 2),
        bias_cad=round(bias, 2),
        sample_months=len(errors),
    )


def _build_projection(
    db_file: Path,
    *,
    settings: ForecastV2Settings,
    scenario: ForecastV2Scenario,
    months: int,
    persist_run: bool,
) -> ForecastV2ProjectionResponse:
    history = read_forecast_history(db_file, completed_only=True)
    training_window = _select_training_history(
        history,
        lookback_months=settings.calibration_lookback_months,
        min_activity_cad=settings.calibration_min_activity_cad,
    )
    training_history = training_window.points
    income_model = _calibrate([(row.month, row.income_cad) for row in training_history])
    expense_model = _calibrate([(row.month, row.expenses_cad) for row in training_history])
    events = _events_index(settings)

    current_month = datetime.now().strftime("%Y-%m")
    anchor_month = history[-1].month if history else _previous_month(current_month)
    iter_month = anchor_month

    starting_cash = _starting_cash(db_file, settings)
    cash = starting_cash
    lower_cash = starting_cash
    upper_cash = starting_cash

    income_spread = _series_spread(income_model)
    expense_spread = _series_spread(expense_model)
    investing_base = settings.monthly_investing_cad * scenario.investing_multiplier

    points: list[ForecastV2ProjectionPoint] = []
    runway_month: str | None = None
    for step in range(1, months + 1):
        iter_month = _next_month(iter_month)
        income = _predict_component(
            income_model,
            month=iter_month,
            step=step,
            annual_growth_pct=settings.income_growth_annual_pct,
            multiplier=scenario.income_multiplier,
        )
        expenses = _predict_component(
            expense_model,
            month=iter_month,
            step=step,
            annual_growth_pct=settings.expense_growth_annual_pct,
            multiplier=scenario.expense_multiplier,
        )
        investing = investing_base

        income += events.get((iter_month, "income"), 0.0)
        expenses += events.get((iter_month, "expense"), 0.0)
        investing += events.get((iter_month, "investing"), 0.0)

        net = income - expenses - investing
        start_cash = cash
        end_cash = start_cash + net

        lower_net = (income - income_spread) - (expenses + expense_spread) - investing
        upper_net = (income + income_spread) - max(0.0, expenses - expense_spread) - investing
        next_lower_cash = lower_cash + lower_net
        next_upper_cash = upper_cash + upper_net
        if next_lower_cash > next_upper_cash:
            next_lower_cash, next_upper_cash = next_upper_cash, next_lower_cash

        points.append(
            ForecastV2ProjectionPoint(
                month=iter_month,
                income_cad=round(income, 2),
                expenses_cad=round(expenses, 2),
                investing_cad=round(investing, 2),
                net_cad=round(net, 2),
                starting_cash_cad=round(start_cash, 2),
                ending_cash_cad=round(end_cash, 2),
                lower_ending_cash_cad=round(next_lower_cash, 2),
                upper_ending_cash_cad=round(next_upper_cash, 2),
            )
        )

        cash = end_cash
        lower_cash = next_lower_cash
        upper_cash = next_upper_cash
        if runway_month is None and end_cash < 0:
            runway_month = iter_month

    metrics = _backtest(training_history, settings, scenario)
    generated_at = datetime.now(UTC).isoformat()

    if persist_run:
        write_forecast_v2_run(
            db_file,
            generated_at=generated_at,
            scenario_key=scenario.scenario_key,
            months=months,
            metrics={
                "mae_cad": metrics.mae_cad,
                "mape_pct": metrics.mape_pct,
                "bias_cad": metrics.bias_cad,
                "sample_months": metrics.sample_months,
            },
        )

    return ForecastV2ProjectionResponse(
        scenario_key=scenario.scenario_key,
        months=months,
        generated_at=generated_at,
        starting_cash_cad=round(starting_cash, 2),
        runway_month=runway_month,
        training_months_used=len(training_history),
        training_months_dropped_low_activity=training_window.dropped_low_activity,
        training_window_start_month=training_history[0].month if training_history else None,
        training_window_end_month=training_history[-1].month if training_history else None,
        backtest_metrics=metrics,
        points=points,
    )


def build_forecast_v2_projection(
    db_file: Path,
    *,
    scenario_key: str,
    months: int | None = None,
) -> ForecastV2ProjectionResponse:
    settings = read_forecast_v2_settings(db_file)
    scenario = _scenario(settings, scenario_key)
    horizon = months if months is not None else settings.default_horizon_months
    horizon = max(1, min(24, horizon))
    return _build_projection(
        db_file,
        settings=settings,
        scenario=scenario,
        months=horizon,
        persist_run=True,
    )


def build_forecast_v2_compare(
    db_file: Path,
    *,
    months: int | None = None,
) -> ForecastV2CompareResponse:
    settings = read_forecast_v2_settings(db_file)
    horizon = months if months is not None else settings.default_horizon_months
    horizon = max(1, min(24, horizon))

    summaries: list[ForecastV2ScenarioSummary] = []
    for scenario_key in ("base", "conservative", "optimistic"):
        scenario = _scenario(settings, scenario_key)
        projection = _build_projection(
            db_file,
            settings=settings,
            scenario=scenario,
            months=horizon,
            persist_run=False,
        )
        total_income = sum(point.income_cad for point in projection.points)
        total_expenses = sum(point.expenses_cad for point in projection.points)
        total_investing = sum(point.investing_cad for point in projection.points)
        net_total = sum(point.net_cad for point in projection.points)
        ending_cash = projection.points[-1].ending_cash_cad if projection.points else projection.starting_cash_cad
        summaries.append(
            ForecastV2ScenarioSummary(
                scenario_key=scenario_key,
                ending_cash_cad=round(ending_cash, 2),
                runway_month=projection.runway_month,
                total_income_cad=round(total_income, 2),
                total_expenses_cad=round(total_expenses, 2),
                total_investing_cad=round(total_investing, 2),
                net_total_cad=round(net_total, 2),
                backtest_metrics=projection.backtest_metrics,
            )
        )

    return ForecastV2CompareResponse(
        months=horizon,
        generated_at=datetime.now(UTC).isoformat(),
        scenarios=summaries,
    )
