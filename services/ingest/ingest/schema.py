from __future__ import annotations

import sqlite3


SCHEMA_SQL = """
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS net_worth_daily (
  as_of_date TEXT PRIMARY KEY,
  net_worth_cad REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS spending_monthly (
  month TEXT NOT NULL,
  category TEXT NOT NULL,
  amount_cad REAL NOT NULL,
  PRIMARY KEY (month, category)
);

CREATE TABLE IF NOT EXISTS spending_postings (
  month TEXT NOT NULL,
  category TEXT NOT NULL,
  posting_date TEXT NOT NULL,
  payee TEXT NOT NULL,
  narration TEXT NOT NULL,
  amount_cad REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS income_monthly (
  month TEXT NOT NULL,
  category TEXT NOT NULL,
  amount_cad REAL NOT NULL,
  PRIMARY KEY (month, category)
);

CREATE TABLE IF NOT EXISTS income_postings (
  month TEXT NOT NULL,
  category TEXT NOT NULL,
  posting_date TEXT NOT NULL,
  payee TEXT NOT NULL,
  narration TEXT NOT NULL,
  amount_cad REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS account_balances_latest (
  account TEXT PRIMARY KEY,
  amount_cad REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS budget_suggestions (
  month TEXT NOT NULL,
  category TEXT NOT NULL,
  suggested_cad REAL NOT NULL,
  source_window_months INTEGER NOT NULL,
  generated_at TEXT NOT NULL,
  PRIMARY KEY (month, category)
);

CREATE TABLE IF NOT EXISTS forecast_monthly (
  month TEXT PRIMARY KEY,
  predicted_expenses_cad REAL NOT NULL,
  lower_cad REAL NOT NULL,
  upper_cad REAL NOT NULL,
  model_version TEXT NOT NULL,
  generated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS forecast_run (
  generated_at TEXT PRIMARY KEY,
  model_version TEXT NOT NULL,
  assumptions_json TEXT NOT NULL
);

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

CREATE INDEX IF NOT EXISTS idx_spending_monthly_month ON spending_monthly(month);
CREATE INDEX IF NOT EXISTS idx_spending_postings_month_category ON spending_postings(month, category);
CREATE INDEX IF NOT EXISTS idx_income_monthly_month ON income_monthly(month);
CREATE INDEX IF NOT EXISTS idx_income_postings_month_category ON income_postings(month, category);
CREATE INDEX IF NOT EXISTS idx_budget_suggestions_month ON budget_suggestions(month);
CREATE INDEX IF NOT EXISTS idx_forecast_monthly_generated_at ON forecast_monthly(generated_at);
CREATE INDEX IF NOT EXISTS idx_forecast_events_month_type ON forecast_events(month, event_type);

CREATE TABLE IF NOT EXISTS budget_overrides (
  month      TEXT NOT NULL,
  category   TEXT NOT NULL,
  amount_cad REAL NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (month, category)
);

CREATE INDEX IF NOT EXISTS idx_budget_overrides_month ON budget_overrides(month);

CREATE TABLE IF NOT EXISTS budget_savings_accounts (
  account TEXT PRIMARY KEY,
  added_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS budget_category_type_overrides (
  category TEXT PRIMARY KEY,
  category_type TEXT NOT NULL CHECK(category_type IN ('fixed', 'non_monthly_fixed', 'discretionary')),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS budget_hidden_categories (
  category TEXT PRIMARY KEY,
  hidden_at TEXT NOT NULL
);
"""


def ensure_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA_SQL)
