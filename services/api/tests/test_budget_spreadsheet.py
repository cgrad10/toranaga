import json
import sqlite3
from pathlib import Path

from fastapi.testclient import TestClient

import app.main as main_module


def _seed_budget_db(path: str) -> None:
    conn = sqlite3.connect(path)
    try:
        conn.executescript(
            """
            CREATE TABLE income_monthly (
              month TEXT NOT NULL,
              category TEXT NOT NULL,
              amount_cad REAL NOT NULL,
              PRIMARY KEY (month, category)
            );

            CREATE TABLE spending_monthly (
              month TEXT NOT NULL,
              category TEXT NOT NULL,
              amount_cad REAL NOT NULL,
              PRIMARY KEY (month, category)
            );

            CREATE TABLE budget_savings_accounts (
              account TEXT PRIMARY KEY,
              added_at TEXT NOT NULL
            );
            """
        )

        # Income data
        conn.executemany(
            "INSERT INTO income_monthly(month, category, amount_cad) VALUES (?, ?, ?)",
            [
                ("2026-01", "Salary", 7500.0),
                ("2026-01", "OtherIncome", 500.0),
                ("2026-02", "Salary", 7500.0),
            ],
        )

        # Spending data
        conn.executemany(
            "INSERT INTO spending_monthly(month, category, amount_cad) VALUES (?, ?, ?)",
            [
                ("2026-01", "Mortgage", 2000.0),
                ("2026-01", "Groceries", 850.0),
                ("2026-02", "Mortgage", 2000.0),
                ("2026-02", "Groceries", 900.0),
                # Add several months of history for classify_categories
                ("2025-06", "Mortgage", 2000.0),
                ("2025-06", "Groceries", 800.0),
                ("2025-07", "Mortgage", 2000.0),
                ("2025-07", "Groceries", 810.0),
                ("2025-08", "Mortgage", 2000.0),
                ("2025-08", "Groceries", 820.0),
            ],
        )

        conn.commit()
    finally:
        conn.close()


def test_spreadsheet_includes_savings_categories(monkeypatch, tmp_path: Path) -> None:
    db_path = tmp_path / "budget.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")
    budget_json_path = tmp_path / "budget.json"
    budget_json_path.write_text(
        json.dumps(
            {
                "fixed_categories": ["Mortgage"],
                "budgets_cad": {"Mortgage": 2000.0, "Groceries": 900.0},
            }
        )
    )

    _seed_budget_db(str(db_path))

    # Seed savings accounts in DB
    conn = sqlite3.connect(str(db_path))
    try:
        conn.executemany(
            "INSERT INTO budget_savings_accounts(account, added_at) VALUES (?, ?)",
            [
                ("Assets:Cooper:Emergency-Fund", "2026-01-01T00:00:00"),
                ("Assets:Cooper:RRSP", "2026-01-01T00:00:00"),
                ("Assets:Cooper:TFSA", "2026-01-01T00:00:00"),
            ],
        )
        conn.commit()
    finally:
        conn.close()

    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))
    monkeypatch.setenv("BEANCOUNT_BUDGET_CONFIG", str(budget_json_path))

    with TestClient(main_module.app) as client:
        response = client.get("/budgets/spreadsheet", params={"year": "2026"})

    assert response.status_code == 200
    data = response.json()

    # Savings categories should appear with category_type "savings"
    savings_cats = [c for c in data["categories"] if c["category_type"] == "savings"]
    savings_names = {c["category"] for c in savings_cats}
    assert savings_names == {"Assets:Cooper:RRSP", "Assets:Cooper:TFSA", "Assets:Cooper:Emergency-Fund"}

    # Verify recommended_cad is 0.0 (no config-based defaults)
    rrsp = next(c for c in savings_cats if c["category"] == "Assets:Cooper:RRSP")
    assert rrsp["recommended_cad"] == 0.0
    assert rrsp["cv"] == 0.0
    assert rrsp["actuals"] == {}

    # Budget should default to 0.0 when no override
    assert rrsp["budgets"]["2026-01"] == 0.0


def test_category_sources_endpoint(monkeypatch, tmp_path: Path) -> None:
    db_path = tmp_path / "sources.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")
    budget_json_path = tmp_path / "budget.json"
    budget_json_path.write_text(
        json.dumps(
            {
                "expense_rules": [
                    {"category": "Mortgage", "account_regex": "^Expenses:Mortgage"},
                    {"category": "Groceries", "account_regex": "^Expenses:Groceries"},
                ],
                "income_rules": [
                    {"category": "Salary", "account_regex": "^Income:Salary"},
                ],
            }
        )
    )

    conn = sqlite3.connect(str(db_path))
    try:
        conn.executescript(
            """
            CREATE TABLE spending_monthly (
              month TEXT NOT NULL,
              category TEXT NOT NULL,
              amount_cad REAL NOT NULL,
              PRIMARY KEY (month, category)
            );
            CREATE TABLE income_monthly (
              month TEXT NOT NULL,
              category TEXT NOT NULL,
              amount_cad REAL NOT NULL,
              PRIMARY KEY (month, category)
            );
            """
        )
        conn.executemany(
            "INSERT INTO spending_monthly(month, category, amount_cad) VALUES (?, ?, ?)",
            [
                ("2026-01", "Mortgage", 2000.0),
                ("2026-01", "Groceries", 850.0),
                ("2026-01", "Dining", 200.0),
            ],
        )
        conn.executemany(
            "INSERT INTO income_monthly(month, category, amount_cad) VALUES (?, ?, ?)",
            [
                ("2026-01", "Salary", 7500.0),
                ("2026-01", "Dividends", 100.0),
            ],
        )
        conn.commit()
    finally:
        conn.close()

    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))
    monkeypatch.setenv("BEANCOUNT_BUDGET_CONFIG", str(budget_json_path))

    with TestClient(main_module.app) as client:
        response = client.get("/budgets/category-sources")

    assert response.status_code == 200
    sources = response.json()["sources"]

    # Rule-matched categories have the regex
    assert sources["Mortgage"] == "^Expenses:Mortgage"
    assert sources["Groceries"] == "^Expenses:Groceries"
    assert sources["Salary"] == "^Income:Salary"

    # Fallback categories get reconstructed patterns
    assert sources["Dining"] == "Expenses:Dining"
    assert sources["Dividends"] == "Income:Dividends"


def test_spreadsheet_unallocated_cad_computation(monkeypatch, tmp_path: Path) -> None:
    db_path = tmp_path / "budget.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")
    budget_json_path = tmp_path / "budget.json"
    budget_json_path.write_text(
        json.dumps(
            {
                "fixed_categories": ["Mortgage"],
                "budgets_cad": {"Mortgage": 2000.0, "Groceries": 900.0},
            }
        )
    )

    _seed_budget_db(str(db_path))

    # Seed savings account + override
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute(
            "INSERT INTO budget_savings_accounts(account, added_at) VALUES (?, ?)",
            ("Assets:Cooper:RRSP", "2026-01-01T00:00:00"),
        )
        conn.execute(
            "CREATE TABLE IF NOT EXISTS budget_overrides "
            "(month TEXT NOT NULL, category TEXT NOT NULL, amount_cad REAL NOT NULL, "
            "updated_at TEXT NOT NULL, PRIMARY KEY (month, category))"
        )
        conn.execute(
            "INSERT INTO budget_overrides(month, category, amount_cad, updated_at) VALUES (?, ?, ?, ?)",
            ("2026-01", "Assets:Cooper:RRSP", 500.0, "2026-01-01T00:00:00"),
        )
        conn.commit()
    finally:
        conn.close()

    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))
    monkeypatch.setenv("BEANCOUNT_BUDGET_CONFIG", str(budget_json_path))

    with TestClient(main_module.app) as client:
        response = client.get("/budgets/spreadsheet", params={"year": "2026"})

    assert response.status_code == 200
    data = response.json()

    summary_jan = data["summary_by_month"]["2026-01"]
    assert "unallocated_cad" in summary_jan
    assert summary_jan["savings_cad"] == 500.0

    # unallocated = income - fixed - non_monthly_fixed - savings - discretionary
    income = data["income_by_month"].get("2026-01", 0)
    expected_unallocated = (
        income
        - summary_jan["fixed_cad"]
        - summary_jan["non_monthly_fixed_cad"]
        - summary_jan["savings_cad"]
        - summary_jan["discretionary_cad"]
    )
    assert summary_jan["unallocated_cad"] == expected_unallocated


def test_spreadsheet_income_categories_by_month(monkeypatch, tmp_path: Path) -> None:
    db_path = tmp_path / "budget.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")
    budget_json_path = tmp_path / "budget.json"
    budget_json_path.write_text(
        json.dumps(
            {
                "fixed_categories": ["Mortgage"],
                "budgets_cad": {"Mortgage": 2000.0, "Groceries": 900.0},
            }
        )
    )

    _seed_budget_db(str(db_path))
    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))
    monkeypatch.setenv("BEANCOUNT_BUDGET_CONFIG", str(budget_json_path))

    with TestClient(main_module.app) as client:
        response = client.get("/budgets/spreadsheet", params={"year": "2026"})

    assert response.status_code == 200
    data = response.json()

    assert "income_categories_by_month" in data
    jan_income = data["income_categories_by_month"]["2026-01"]
    assert jan_income["Salary"] == 7500.0
    assert jan_income["OtherIncome"] == 500.0

    # Feb only has Salary
    feb_income = data["income_categories_by_month"]["2026-02"]
    assert feb_income["Salary"] == 7500.0
    assert "OtherIncome" not in feb_income


def test_spreadsheet_includes_configured_categories_without_spending(monkeypatch, tmp_path: Path) -> None:
    """Categories in budgets_cad/fixed_categories config appear even without spending history."""
    db_path = tmp_path / "budget.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")
    budget_json_path = tmp_path / "budget.json"
    budget_json_path.write_text(
        json.dumps(
            {
                "fixed_categories": ["Mortgage", "Daycare", "Car Loan"],
                "budgets_cad": {"Mortgage": 2000.0, "Daycare": 1800.0, "Car Loan": 500.0, "Groceries": 900.0},
            }
        )
    )

    _seed_budget_db(str(db_path))  # Only has Mortgage and Groceries spending
    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))
    monkeypatch.setenv("BEANCOUNT_BUDGET_CONFIG", str(budget_json_path))

    with TestClient(main_module.app) as client:
        response = client.get("/budgets/spreadsheet", params={"year": "2026"})

    assert response.status_code == 200
    data = response.json()

    cat_names = {c["category"] for c in data["categories"]}
    # Daycare and Car Loan should appear even though they have no spending data
    assert "Daycare" in cat_names
    assert "Car Loan" in cat_names

    daycare = next(c for c in data["categories"] if c["category"] == "Daycare")
    assert daycare["category_type"] == "fixed"
    assert daycare["recommended_cad"] == 1800.0
    assert daycare["actuals"] == {}


def test_spreadsheet_non_monthly_fixed_categories(monkeypatch, tmp_path: Path) -> None:
    db_path = tmp_path / "budget.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")
    budget_json_path = tmp_path / "budget.json"
    budget_json_path.write_text(
        json.dumps(
            {
                "fixed_categories": ["Mortgage"],
                "non_monthly_fixed_categories": ["Insurance"],
                "budgets_cad": {"Mortgage": 2000.0, "Insurance": 400.0, "Groceries": 900.0},
            }
        )
    )

    _seed_budget_db(str(db_path))
    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))
    monkeypatch.setenv("BEANCOUNT_BUDGET_CONFIG", str(budget_json_path))

    with TestClient(main_module.app) as client:
        response = client.get("/budgets/spreadsheet", params={"year": "2026"})

    assert response.status_code == 200
    data = response.json()

    insurance = next(c for c in data["categories"] if c["category"] == "Insurance")
    assert insurance["category_type"] == "non_monthly_fixed"
    assert insurance["recommended_cad"] == 400.0

    # non_monthly_fixed_cad should appear in summary
    summary_jan = data["summary_by_month"]["2026-01"]
    assert "non_monthly_fixed_cad" in summary_jan
    assert summary_jan["non_monthly_fixed_cad"] == 400.0


def test_spreadsheet_income_budgets_by_month_with_estimates(monkeypatch, tmp_path: Path) -> None:
    db_path = tmp_path / "budget.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")
    budget_json_path = tmp_path / "budget.json"
    budget_json_path.write_text(
        json.dumps(
            {
                "fixed_categories": ["Mortgage"],
                "budgets_cad": {"Mortgage": 2000.0, "Groceries": 900.0},
            }
        )
    )

    _seed_budget_db(str(db_path))
    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))
    monkeypatch.setenv("BEANCOUNT_BUDGET_CONFIG", str(budget_json_path))

    with TestClient(main_module.app) as client:
        response = client.get("/budgets/spreadsheet", params={"year": "2026"})

    assert response.status_code == 200
    data = response.json()

    assert "income_budgets_by_month" in data
    # Salary appears in Jan and Feb, so estimate = mean(7500, 7500) = 7500
    jan_budgets = data["income_budgets_by_month"]["2026-01"]
    assert "Salary" in jan_budgets
    assert jan_budgets["Salary"] == 7500.0
    # OtherIncome only in Jan, so estimate = 500 (mean of single value)
    assert jan_budgets["OtherIncome"] == 500.0


def test_spreadsheet_income_override_overrides_estimate(monkeypatch, tmp_path: Path) -> None:
    db_path = tmp_path / "budget.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")
    budget_json_path = tmp_path / "budget.json"
    budget_json_path.write_text(
        json.dumps(
            {
                "fixed_categories": ["Mortgage"],
                "budgets_cad": {"Mortgage": 2000.0},
            }
        )
    )

    _seed_budget_db(str(db_path))

    # Insert an override for Salary income in Jan
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS budget_overrides "
            "(month TEXT NOT NULL, category TEXT NOT NULL, amount_cad REAL NOT NULL, "
            "updated_at TEXT NOT NULL, PRIMARY KEY (month, category))"
        )
        conn.execute(
            "INSERT INTO budget_overrides(month, category, amount_cad, updated_at) VALUES (?, ?, ?, ?)",
            ("2026-01", "Salary", 9000.0, "2026-01-01T00:00:00"),
        )
        conn.commit()
    finally:
        conn.close()

    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))
    monkeypatch.setenv("BEANCOUNT_BUDGET_CONFIG", str(budget_json_path))

    with TestClient(main_module.app) as client:
        response = client.get("/budgets/spreadsheet", params={"year": "2026"})

    assert response.status_code == 200
    data = response.json()

    # Override should take precedence over estimate
    jan_budgets = data["income_budgets_by_month"]["2026-01"]
    assert jan_budgets["Salary"] == 9000.0


def test_spreadsheet_unallocated_uses_budgeted_income(monkeypatch, tmp_path: Path) -> None:
    db_path = tmp_path / "budget.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")
    budget_json_path = tmp_path / "budget.json"
    budget_json_path.write_text(
        json.dumps(
            {
                "fixed_categories": ["Mortgage"],
                "budgets_cad": {"Mortgage": 2000.0, "Groceries": 900.0},
            }
        )
    )

    _seed_budget_db(str(db_path))

    # Seed savings account + override
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute(
            "INSERT INTO budget_savings_accounts(account, added_at) VALUES (?, ?)",
            ("Assets:Cooper:RRSP", "2026-01-01T00:00:00"),
        )
        conn.execute(
            "CREATE TABLE IF NOT EXISTS budget_overrides "
            "(month TEXT NOT NULL, category TEXT NOT NULL, amount_cad REAL NOT NULL, "
            "updated_at TEXT NOT NULL, PRIMARY KEY (month, category))"
        )
        conn.execute(
            "INSERT INTO budget_overrides(month, category, amount_cad, updated_at) VALUES (?, ?, ?, ?)",
            ("2026-01", "Assets:Cooper:RRSP", 500.0, "2026-01-01T00:00:00"),
        )
        conn.commit()
    finally:
        conn.close()

    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))
    monkeypatch.setenv("BEANCOUNT_BUDGET_CONFIG", str(budget_json_path))

    with TestClient(main_module.app) as client:
        response = client.get("/budgets/spreadsheet", params={"year": "2026"})

    assert response.status_code == 200
    data = response.json()

    summary_jan = data["summary_by_month"]["2026-01"]
    budgeted_income = sum(data["income_budgets_by_month"]["2026-01"].values())
    expected_unallocated = (
        budgeted_income
        - summary_jan["fixed_cad"]
        - summary_jan["non_monthly_fixed_cad"]
        - summary_jan["savings_cad"]
        - summary_jan["discretionary_cad"]
    )
    assert summary_jan["unallocated_cad"] == expected_unallocated


def test_add_remove_savings_account(monkeypatch, tmp_path: Path) -> None:
    db_path = tmp_path / "budget.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")
    budget_json_path = tmp_path / "budget.json"
    budget_json_path.write_text(json.dumps({"fixed_categories": [], "budgets_cad": {}}))

    _seed_budget_db(str(db_path))
    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))
    monkeypatch.setenv("BEANCOUNT_BUDGET_CONFIG", str(budget_json_path))

    with TestClient(main_module.app) as client:
        # Add an account
        resp = client.post("/budgets/savings-accounts", json={"account": "Assets:Cooper:RRSP"})
        assert resp.status_code == 200
        assert resp.json() == {"ok": True}

        # Verify it appears in GET
        resp = client.get("/budgets/savings-accounts")
        assert resp.status_code == 200
        data = resp.json()
        assert "Assets:Cooper:RRSP" in data["selected"]

        # Remove it
        resp = client.delete("/budgets/savings-accounts/Assets:Cooper:RRSP")
        assert resp.status_code == 200
        assert resp.json() == {"ok": True}

        # Verify it's gone
        resp = client.get("/budgets/savings-accounts")
        assert resp.status_code == 200
        assert "Assets:Cooper:RRSP" not in resp.json()["selected"]

        # Remove non-existent returns 404
        resp = client.delete("/budgets/savings-accounts/Assets:Nope")
        assert resp.status_code == 404


def test_savings_accounts_endpoint(monkeypatch, tmp_path: Path) -> None:
    db_path = tmp_path / "budget.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")
    budget_json_path = tmp_path / "budget.json"
    budget_json_path.write_text(json.dumps({"fixed_categories": [], "budgets_cad": {}}))

    _seed_budget_db(str(db_path))

    # Seed account_balances_latest and budget_savings_accounts
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS account_balances_latest "
            "(account TEXT PRIMARY KEY, amount_cad REAL NOT NULL)"
        )
        conn.executemany(
            "INSERT INTO account_balances_latest(account, amount_cad) VALUES (?, ?)",
            [
                ("Assets:Cooper:RRSP", 10000.0),
                ("Assets:Cooper:TFSA", 5000.0),
                ("Liabilities:Card", -300.0),
            ],
        )
        conn.execute(
            "INSERT INTO budget_savings_accounts(account, added_at) VALUES (?, ?)",
            ("Assets:Cooper:RRSP", "2026-01-01T00:00:00"),
        )
        conn.commit()
    finally:
        conn.close()

    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))
    monkeypatch.setenv("BEANCOUNT_BUDGET_CONFIG", str(budget_json_path))

    with TestClient(main_module.app) as client:
        resp = client.get("/budgets/savings-accounts")

    assert resp.status_code == 200
    data = resp.json()
    assert data["selected"] == ["Assets:Cooper:RRSP"]
    assert "Assets:Cooper:RRSP" in data["available"]
    assert "Assets:Cooper:TFSA" in data["available"]
    # Liabilities should not appear
    assert "Liabilities:Card" not in data["available"]


def test_category_types_get_put_delete(monkeypatch, tmp_path: Path) -> None:
    db_path = tmp_path / "budget.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")
    budget_json_path = tmp_path / "budget.json"
    budget_json_path.write_text(
        json.dumps(
            {
                "fixed_categories": ["Mortgage"],
                "budgets_cad": {"Mortgage": 2000.0, "Groceries": 900.0},
            }
        )
    )

    _seed_budget_db(str(db_path))
    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))
    monkeypatch.setenv("BEANCOUNT_BUDGET_CONFIG", str(budget_json_path))

    with TestClient(main_module.app) as client:
        # GET returns categories with category_type, cv, mean_cad, source
        resp = client.get("/budgets/category-types")
        assert resp.status_code == 200
        data = resp.json()
        assert "categories" in data
        cats = {c["category"]: c for c in data["categories"]}
        assert "Mortgage" in cats
        assert cats["Mortgage"]["source"] == "config"
        assert cats["Mortgage"]["category_type"] == "fixed"
        assert "cv" in cats["Mortgage"]
        assert "mean_cad" in cats["Mortgage"]

        # Groceries should be auto-classified
        assert "Groceries" in cats
        assert cats["Groceries"]["source"] == "auto"

        # PUT: set Groceries as non_monthly_fixed (user override)
        resp = client.put(
            f"/budgets/category-types/{cats['Groceries']['category']}",
            json={"category_type": "non_monthly_fixed"},
        )
        assert resp.status_code == 200
        assert resp.json()["category_type"] == "non_monthly_fixed"

        # Verify source changed to "user"
        resp = client.get("/budgets/category-types")
        cats = {c["category"]: c for c in resp.json()["categories"]}
        assert cats["Groceries"]["source"] == "user"
        assert cats["Groceries"]["category_type"] == "non_monthly_fixed"

        # PUT: change Mortgage to discretionary (user override overrides config)
        resp = client.put("/budgets/category-types/Mortgage", json={"category_type": "discretionary"})
        assert resp.status_code == 200

        resp = client.get("/budgets/category-types")
        cats = {c["category"]: c for c in resp.json()["categories"]}
        assert cats["Mortgage"]["source"] == "user"
        assert cats["Mortgage"]["category_type"] == "discretionary"

        # Spreadsheet should reflect the override
        resp = client.get("/budgets/spreadsheet", params={"year": "2026"})
        assert resp.status_code == 200
        ss_cats = {c["category"]: c for c in resp.json()["categories"]}
        assert ss_cats["Mortgage"]["category_type"] == "discretionary"
        assert ss_cats["Groceries"]["category_type"] == "non_monthly_fixed"

        # DELETE: remove Groceries override, reverts to auto
        resp = client.delete("/budgets/category-types/Groceries")
        assert resp.status_code == 200

        resp = client.get("/budgets/category-types")
        cats = {c["category"]: c for c in resp.json()["categories"]}
        assert cats["Groceries"]["source"] == "auto"

        # DELETE non-existent override returns 404
        resp = client.delete("/budgets/category-types/NonExistent")
        assert resp.status_code == 404

        # PUT with invalid payload returns 422
        resp = client.put("/budgets/category-types/Mortgage", json={"category_type": "bogus"})
        assert resp.status_code == 422


def test_hidden_categories_excluded_from_spreadsheet(monkeypatch, tmp_path: Path) -> None:
    db_path = tmp_path / "budget.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")
    budget_json_path = tmp_path / "budget.json"
    budget_json_path.write_text(
        json.dumps(
            {
                "fixed_categories": ["Mortgage"],
                "budgets_cad": {"Mortgage": 2000.0, "Groceries": 900.0},
            }
        )
    )

    _seed_budget_db(str(db_path))
    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))
    monkeypatch.setenv("BEANCOUNT_BUDGET_CONFIG", str(budget_json_path))

    with TestClient(main_module.app) as client:
        # Verify Groceries is present initially
        resp = client.get("/budgets/spreadsheet", params={"year": "2026"})
        assert resp.status_code == 200
        cat_names = {c["category"] for c in resp.json()["categories"]}
        assert "Groceries" in cat_names

        # Hide Groceries
        resp = client.put("/budgets/hidden-categories/Groceries")
        assert resp.status_code == 200
        assert resp.json()["ok"] is True

        # Verify Groceries is absent from spreadsheet
        resp = client.get("/budgets/spreadsheet", params={"year": "2026"})
        assert resp.status_code == 200
        cat_names = {c["category"] for c in resp.json()["categories"]}
        assert "Groceries" not in cat_names

        # Verify category-types shows hidden flag
        resp = client.get("/budgets/category-types")
        assert resp.status_code == 200
        cats = {c["category"]: c for c in resp.json()["categories"]}
        assert cats["Groceries"]["hidden"] is True
        assert cats["Mortgage"]["hidden"] is False

        # Unhide Groceries
        resp = client.delete("/budgets/hidden-categories/Groceries")
        assert resp.status_code == 200

        # Verify Groceries is back in spreadsheet
        resp = client.get("/budgets/spreadsheet", params={"year": "2026"})
        assert resp.status_code == 200
        cat_names = {c["category"] for c in resp.json()["categories"]}
        assert "Groceries" in cat_names

        # Unhide non-existent returns 404
        resp = client.delete("/budgets/hidden-categories/NonExistent")
        assert resp.status_code == 404
