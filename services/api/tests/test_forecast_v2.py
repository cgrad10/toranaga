import json
import sqlite3

from fastapi.testclient import TestClient

from app.main import app


def _seed_history_db(path: str) -> None:
    conn = sqlite3.connect(path)
    try:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS income_monthly (
              month TEXT NOT NULL,
              category TEXT NOT NULL,
              amount_cad REAL NOT NULL,
              PRIMARY KEY (month, category)
            );

            CREATE TABLE IF NOT EXISTS spending_monthly (
              month TEXT NOT NULL,
              category TEXT NOT NULL,
              amount_cad REAL NOT NULL,
              PRIMARY KEY (month, category)
            );

            CREATE TABLE IF NOT EXISTS net_worth_daily (
              as_of_date TEXT PRIMARY KEY,
              net_worth_cad REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS account_balances_latest (
              account TEXT PRIMARY KEY,
              amount_cad REAL NOT NULL
            );
            """
        )

        history = [
            ("2025-08", 9000.0, 6100.0),
            ("2025-09", 9100.0, 6200.0),
            ("2025-10", 9050.0, 6400.0),
            ("2025-11", 9200.0, 6500.0),
            ("2025-12", 9150.0, 6300.0),
            ("2026-01", 9250.0, 6400.0),
        ]
        conn.executemany(
            "INSERT INTO income_monthly(month, category, amount_cad) VALUES (?, ?, ?)",
            [(month, "Salary", income) for month, income, _ in history],
        )
        conn.executemany(
            "INSERT INTO spending_monthly(month, category, amount_cad) VALUES (?, ?, ?)",
            [(month, "Core", expenses) for month, _, expenses in history],
        )
        conn.execute(
            "INSERT INTO net_worth_daily(as_of_date, net_worth_cad) VALUES (?, ?)",
            ("2026-01-31", 55000.0),
        )
        conn.executemany(
            "INSERT INTO account_balances_latest(account, amount_cad) VALUES (?, ?)",
            [
                ("Assets:TD:Chequing", 12000.0),
                ("Assets:EQBank:Emergency-Fund", 8000.0),
                ("Liabilities:WestJet:Credit-Card", -1500.0),
            ],
        )
        conn.commit()
    finally:
        conn.close()


def test_forecast_v2_migrates_from_json(monkeypatch, tmp_path) -> None:
    db_path = tmp_path / "forecast-v2.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text(
        json.dumps(
            {
                "months_ahead": 8,
                "starting_cash_cad": 15000.0,
                "starting_cash_accounts_regex": "^Assets:(TD:Chequing|EQBank:Emergency-Fund)$",
                "annual_income_growth_pct": 2.5,
                "annual_expense_growth_pct": 1.5,
                "monthly_investing_cad": 600.0,
                "one_time_events": [
                    {
                        "month": "2026-06",
                        "event_type": "expense",
                        "amount_cad": 2200.0,
                        "label": "Car repair",
                        "is_enabled": True,
                    }
                ],
            }
        )
    )

    _seed_history_db(str(db_path))
    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))

    client = TestClient(app)
    response = client.get("/forecast/v2/settings")
    assert response.status_code == 200
    payload = response.json()["settings"]

    assert payload["default_horizon_months"] == 8
    assert payload["starting_cash_mode"] == "from_accounts"
    assert payload["monthly_investing_cad"] == 600.0
    assert payload["calibration_lookback_months"] == 12
    assert payload["calibration_min_activity_cad"] == 1000.0
    assert len(payload["scenarios"]) == 3
    assert len(payload["events"]) == 1
    assert payload["events"][0]["month"] == "2026-06"


def test_forecast_v2_settings_put_and_projection(monkeypatch, tmp_path) -> None:
    db_path = tmp_path / "forecast-v2.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")
    _seed_history_db(str(db_path))
    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))

    client = TestClient(app)
    current = client.get("/forecast/v2/settings").json()["settings"]
    current["default_horizon_months"] = 6
    current["starting_cash_mode"] = "fixed"
    current["starting_cash_fixed_cad"] = 40000.0
    current["income_growth_annual_pct"] = 3.5
    current["expense_growth_annual_pct"] = 2.0
    current["monthly_investing_cad"] = 750.0
    current["calibration_lookback_months"] = 10
    current["calibration_min_activity_cad"] = 850.0
    current["events"] = [
        {
            "month": "2026-04",
            "event_type": "expense",
            "amount_cad": 1800.0,
            "label": "Dental",
            "is_enabled": True,
        }
    ]

    put_response = client.put("/forecast/v2/settings", json=current)
    assert put_response.status_code == 200
    saved = put_response.json()["settings"]
    assert saved["default_horizon_months"] == 6
    assert saved["starting_cash_mode"] == "fixed"
    assert saved["starting_cash_fixed_cad"] == 40000.0
    assert saved["calibration_lookback_months"] == 10
    assert saved["calibration_min_activity_cad"] == 850.0
    assert saved["events"][0]["label"] == "Dental"

    projection_response = client.get("/forecast/v2/projection", params={"scenario": "base", "months": 6})
    assert projection_response.status_code == 200
    projection = projection_response.json()
    assert projection["scenario_key"] == "base"
    assert len(projection["points"]) == 6
    assert projection["training_months_used"] >= 1
    assert projection["points"][0]["lower_ending_cash_cad"] <= projection["points"][0]["upper_ending_cash_cad"]

    compare_response = client.get("/forecast/v2/projection/compare", params={"months": 6})
    assert compare_response.status_code == 200
    compare = compare_response.json()
    assert compare["months"] == 6
    keys = [item["scenario_key"] for item in compare["scenarios"]]
    assert keys == ["base", "conservative", "optimistic"]


def test_forecast_v2_rejects_invalid_event_month(monkeypatch, tmp_path) -> None:
    db_path = tmp_path / "forecast-v2.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")
    _seed_history_db(str(db_path))
    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))

    client = TestClient(app)
    settings = client.get("/forecast/v2/settings").json()["settings"]
    settings["events"] = [
        {
            "month": "2026-13",
            "event_type": "expense",
            "amount_cad": 100.0,
            "label": "Invalid",
            "is_enabled": True,
        }
    ]
    response = client.put("/forecast/v2/settings", json=settings)
    assert response.status_code == 422


def test_forecast_v2_rejects_invalid_calibration_bounds(monkeypatch, tmp_path) -> None:
    db_path = tmp_path / "forecast-v2-invalid-calibration.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")
    _seed_history_db(str(db_path))
    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))

    client = TestClient(app)
    settings = client.get("/forecast/v2/settings").json()["settings"]

    settings["calibration_lookback_months"] = 0
    response = client.put("/forecast/v2/settings", json=settings)
    assert response.status_code == 422

    settings = client.get("/forecast/v2/settings").json()["settings"]
    settings["calibration_min_activity_cad"] = -1.0
    response = client.put("/forecast/v2/settings", json=settings)
    assert response.status_code == 422


def test_forecast_v2_backtest_excludes_zero_gap_months(monkeypatch, tmp_path) -> None:
    db_path = tmp_path / "forecast-v2-gap.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")

    conn = sqlite3.connect(db_path)
    try:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS income_monthly (
              month TEXT NOT NULL,
              category TEXT NOT NULL,
              amount_cad REAL NOT NULL,
              PRIMARY KEY (month, category)
            );

            CREATE TABLE IF NOT EXISTS spending_monthly (
              month TEXT NOT NULL,
              category TEXT NOT NULL,
              amount_cad REAL NOT NULL,
              PRIMARY KEY (month, category)
            );

            CREATE TABLE IF NOT EXISTS net_worth_daily (
              as_of_date TEXT PRIMARY KEY,
              net_worth_cad REAL NOT NULL
            );
            """
        )
        # Missing 2025-11 on purpose; repository will fill it as 0 for timeline,
        # but forecast fitting/backtest should ignore that synthetic zero-gap month.
        history = [
            ("2025-08", 9000.0, 6100.0),
            ("2025-09", 9100.0, 6200.0),
            ("2025-10", 9050.0, 6400.0),
            ("2025-12", 9200.0, 6500.0),
            ("2026-01", 9150.0, 6300.0),
            ("2026-02", 9250.0, 6400.0),
            ("2026-03", 9300.0, 6500.0),
            ("2026-04", 9350.0, 6600.0),
        ]
        conn.executemany(
            "INSERT INTO income_monthly(month, category, amount_cad) VALUES (?, ?, ?)",
            [(month, "Salary", income) for month, income, _ in history],
        )
        conn.executemany(
            "INSERT INTO spending_monthly(month, category, amount_cad) VALUES (?, ?, ?)",
            [(month, "Core", expenses) for month, _, expenses in history],
        )
        conn.execute(
            "INSERT INTO net_worth_daily(as_of_date, net_worth_cad) VALUES (?, ?)",
            ("2026-04-30", 50000.0),
        )
        conn.commit()
    finally:
        conn.close()

    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))

    client = TestClient(app)
    response = client.get("/forecast/v2/projection", params={"scenario": "base", "months": 6})
    assert response.status_code == 200
    payload = response.json()

    # 8 real months -> 2 backtest samples with min_train=6.
    # If synthetic zero-gap month were included, this would be 3.
    assert payload["backtest_metrics"]["sample_months"] == 2


def test_forecast_v2_filters_low_activity_months(monkeypatch, tmp_path) -> None:
    db_path = tmp_path / "forecast-v2-low-activity.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")

    conn = sqlite3.connect(db_path)
    try:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS income_monthly (
              month TEXT NOT NULL,
              category TEXT NOT NULL,
              amount_cad REAL NOT NULL,
              PRIMARY KEY (month, category)
            );

            CREATE TABLE IF NOT EXISTS spending_monthly (
              month TEXT NOT NULL,
              category TEXT NOT NULL,
              amount_cad REAL NOT NULL,
              PRIMARY KEY (month, category)
            );

            CREATE TABLE IF NOT EXISTS net_worth_daily (
              as_of_date TEXT PRIMARY KEY,
              net_worth_cad REAL NOT NULL
            );
            """
        )
        history = [
            ("2024-12", 9.5, 10.14),
            ("2025-03", 9.76, 0.0),
            ("2025-06", 10.02, 0.0),
            ("2025-09", 3.13, 0.0),
            ("2025-10", 7.15, 0.0),
            ("2025-11", 19215.53, 12488.06),
            ("2025-12", 17158.28, 8879.28),
            ("2026-01", 17628.33, 12881.66),
        ]
        conn.executemany(
            "INSERT INTO income_monthly(month, category, amount_cad) VALUES (?, ?, ?)",
            [(month, "Income", income) for month, income, _ in history],
        )
        conn.executemany(
            "INSERT INTO spending_monthly(month, category, amount_cad) VALUES (?, ?, ?)",
            [(month, "Expenses", expenses) for month, _, expenses in history],
        )
        conn.execute(
            "INSERT INTO net_worth_daily(as_of_date, net_worth_cad) VALUES (?, ?)",
            ("2026-01-31", 50000.0),
        )
        conn.commit()
    finally:
        conn.close()

    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))

    client = TestClient(app)
    settings = client.get("/forecast/v2/settings").json()["settings"]
    settings["calibration_lookback_months"] = 12
    settings["calibration_min_activity_cad"] = 1000.0
    put_response = client.put("/forecast/v2/settings", json=settings)
    assert put_response.status_code == 200

    response = client.get("/forecast/v2/projection", params={"scenario": "base", "months": 6})
    assert response.status_code == 200
    payload = response.json()
    first = payload["points"][0]

    assert payload["training_months_used"] == 3
    assert payload["training_months_dropped_low_activity"] == 5
    assert payload["training_window_start_month"] == "2025-11"
    assert payload["training_window_end_month"] == "2026-01"
    assert first["income_cad"] > 12000
    assert first["expenses_cad"] > 7000
