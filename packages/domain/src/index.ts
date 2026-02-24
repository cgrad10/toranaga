export type NetWorthPoint = {
  as_of_date: string;
  net_worth_cad: number;
};

export type SpendingPoint = {
  month: string;
  category: string;
  amount_cad: number;
};

export type IncomePoint = {
  month: string;
  category: string;
  amount_cad: number;
};

export type MonthlyCashflowPoint = {
  month: string;
  income_cad: number;
  expenses_cad: number;
  net_savings_cad: number;
  savings_rate: number | null;
};

export type BudgetSuggestion = {
  month: string;
  category: string;
  suggested_cad: number;
  source_window_months: number;
  generated_at: string;
};

export type ForecastPoint = {
  month: string;
  predicted_expenses_cad: number;
  lower_cad: number;
  upper_cad: number;
  model_version: string;
  generated_at: string;
};

export type ForecastV2Scenario = {
  scenario_key: "base" | "conservative" | "optimistic";
  income_multiplier: number;
  expense_multiplier: number;
  investing_multiplier: number;
  updated_at?: string;
};

export type ForecastV2Event = {
  id?: number;
  month: string;
  event_type: "income" | "expense" | "investing";
  amount_cad: number;
  label: string;
  is_enabled: boolean;
  updated_at?: string;
};

export type ForecastV2Settings = {
  base_currency: string;
  default_horizon_months: number;
  starting_cash_mode: "fixed" | "from_accounts";
  starting_cash_fixed_cad: number;
  starting_cash_account_regex: string;
  income_growth_annual_pct: number;
  expense_growth_annual_pct: number;
  monthly_investing_cad: number;
  calibration_lookback_months: number;
  calibration_min_activity_cad: number;
  updated_at?: string;
  scenarios: ForecastV2Scenario[];
  events: ForecastV2Event[];
};

export type ForecastV2BacktestMetrics = {
  mae_cad: number;
  mape_pct: number;
  bias_cad: number;
  sample_months: number;
};

export type ForecastV2ProjectionPoint = {
  month: string;
  income_cad: number;
  expenses_cad: number;
  investing_cad: number;
  net_cad: number;
  starting_cash_cad: number;
  ending_cash_cad: number;
  lower_ending_cash_cad: number;
  upper_ending_cash_cad: number;
};

export type ForecastV2ProjectionResponse = {
  scenario_key: "base" | "conservative" | "optimistic";
  months: number;
  generated_at: string;
  starting_cash_cad: number;
  runway_month: string | null;
  training_months_used: number;
  training_months_dropped_low_activity: number;
  training_window_start_month: string | null;
  training_window_end_month: string | null;
  backtest_metrics: ForecastV2BacktestMetrics;
  points: ForecastV2ProjectionPoint[];
};

export type ForecastV2ScenarioSummary = {
  scenario_key: "base" | "conservative" | "optimistic";
  ending_cash_cad: number;
  runway_month: string | null;
  total_income_cad: number;
  total_expenses_cad: number;
  total_investing_cad: number;
  net_total_cad: number;
  backtest_metrics: ForecastV2BacktestMetrics;
};

export type ForecastV2CompareResponse = {
  months: number;
  generated_at: string;
  scenarios: ForecastV2ScenarioSummary[];
};

export type ForecastModel = {
  id: string;
  predict: (history: SpendingPoint[], monthsAhead: number) => ForecastPoint[];
};

export function sumMonthlySpend(points: SpendingPoint[]): number {
  return points.reduce((acc, point) => acc + point.amount_cad, 0);
}
