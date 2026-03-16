import sqlite3

import app.repository as repository_module


def test_missing_ingest_analytics_tables_detects_required_gaps(tmp_path) -> None:
    db_path = tmp_path / "repo-test.db"
    conn = sqlite3.connect(db_path)
    try:
        conn.execute("CREATE TABLE net_worth_daily(as_of_date TEXT PRIMARY KEY, net_worth_cad REAL NOT NULL)")
        conn.commit()
    finally:
        conn.close()

    missing = repository_module.missing_ingest_analytics_tables(db_path)
    assert "net_worth_daily" not in missing
    assert "spending_monthly" in missing
    assert "income_monthly" in missing


def test_read_accounts_cash_balance_matches_regex_and_handles_invalid_regex(tmp_path) -> None:
    db_path = tmp_path / "repo-test.db"
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "CREATE TABLE account_balances_latest(account TEXT PRIMARY KEY, amount_cad REAL NOT NULL)"
        )
        conn.executemany(
            "INSERT INTO account_balances_latest(account, amount_cad) VALUES (?, ?)",
            [
                ("Assets:TD:Chequing", 1200.0),
                ("Assets:EQBank:Savings", 800.0),
                ("Liabilities:Card", -300.0),
            ],
        )
        conn.commit()
    finally:
        conn.close()

    assert repository_module.read_accounts_cash_balance(db_path, r"^Assets:") == 2000.0
    assert repository_module.read_accounts_cash_balance(db_path, r"^Assets:TD:") == 1200.0
    assert repository_module.read_accounts_cash_balance(db_path, r"[") is None
    assert repository_module.read_accounts_cash_balance(db_path, r"^Income:") is None


def test_budget_savings_account_crud(tmp_path) -> None:
    db_path = tmp_path / "repo-test.db"
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "CREATE TABLE budget_savings_accounts (account TEXT PRIMARY KEY, added_at TEXT NOT NULL)"
        )
        conn.commit()
    finally:
        conn.close()

    # Initially empty
    assert repository_module.read_budget_savings_accounts(db_path) == []

    # Add
    assert repository_module.add_budget_savings_account(db_path, "Assets:Cooper:RRSP") is True
    assert repository_module.read_budget_savings_accounts(db_path) == ["Assets:Cooper:RRSP"]

    # Duplicate add returns False
    assert repository_module.add_budget_savings_account(db_path, "Assets:Cooper:RRSP") is False

    # Add another
    assert repository_module.add_budget_savings_account(db_path, "Assets:Cooper:TFSA") is True
    assert repository_module.read_budget_savings_accounts(db_path) == ["Assets:Cooper:RRSP", "Assets:Cooper:TFSA"]

    # Remove
    assert repository_module.remove_budget_savings_account(db_path, "Assets:Cooper:RRSP") is True
    assert repository_module.read_budget_savings_accounts(db_path) == ["Assets:Cooper:TFSA"]

    # Remove non-existent
    assert repository_module.remove_budget_savings_account(db_path, "Assets:Nope") is False


def test_category_type_override_crud(tmp_path) -> None:
    db_path = tmp_path / "repo-test.db"
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "CREATE TABLE budget_category_type_overrides "
            "(category TEXT PRIMARY KEY, category_type TEXT NOT NULL "
            "CHECK(category_type IN ('fixed', 'non_monthly_fixed', 'discretionary')), "
            "updated_at TEXT NOT NULL)"
        )
        conn.commit()
    finally:
        conn.close()

    # Initially empty
    assert repository_module.read_category_type_overrides(db_path) == {}

    # Set override: mark as fixed
    repository_module.set_category_type_override(db_path, "Mortgage", "fixed")
    overrides = repository_module.read_category_type_overrides(db_path)
    assert overrides == {"Mortgage": "fixed"}

    # Set override: mark as discretionary
    repository_module.set_category_type_override(db_path, "Groceries", "discretionary")
    overrides = repository_module.read_category_type_overrides(db_path)
    assert overrides == {"Mortgage": "fixed", "Groceries": "discretionary"}

    # Update existing override
    repository_module.set_category_type_override(db_path, "Mortgage", "non_monthly_fixed")
    overrides = repository_module.read_category_type_overrides(db_path)
    assert overrides["Mortgage"] == "non_monthly_fixed"

    # Remove override
    assert repository_module.remove_category_type_override(db_path, "Mortgage") is True
    overrides = repository_module.read_category_type_overrides(db_path)
    assert "Mortgage" not in overrides

    # Remove non-existent returns False
    assert repository_module.remove_category_type_override(db_path, "Nope") is False


def test_hidden_category_crud(tmp_path) -> None:
    db_path = tmp_path / "repo-test.db"
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "CREATE TABLE budget_hidden_categories (category TEXT PRIMARY KEY, hidden_at TEXT NOT NULL)"
        )
        conn.commit()
    finally:
        conn.close()

    # Initially empty
    assert repository_module.read_hidden_categories(db_path) == set()

    # Hide
    assert repository_module.hide_budget_category(db_path, "Groceries") is True
    assert repository_module.read_hidden_categories(db_path) == {"Groceries"}

    # Duplicate hide returns False
    assert repository_module.hide_budget_category(db_path, "Groceries") is False

    # Hide another
    assert repository_module.hide_budget_category(db_path, "Dining") is True
    assert repository_module.read_hidden_categories(db_path) == {"Groceries", "Dining"}

    # Unhide
    assert repository_module.unhide_budget_category(db_path, "Groceries") is True
    assert repository_module.read_hidden_categories(db_path) == {"Dining"}

    # Unhide non-existent returns False
    assert repository_module.unhide_budget_category(db_path, "Nope") is False


def test_read_category_type_overrides_returns_empty_when_table_missing(tmp_path) -> None:
    db_path = tmp_path / "repo-test.db"
    conn = sqlite3.connect(db_path)
    conn.close()
    assert repository_module.read_category_type_overrides(db_path) == {}


def test_compute_income_estimates_returns_mean_per_category(tmp_path) -> None:
    db_path = tmp_path / "repo-test.db"
    conn = sqlite3.connect(db_path)
    try:
        conn.execute(
            "CREATE TABLE income_monthly (month TEXT NOT NULL, category TEXT NOT NULL, amount_cad REAL NOT NULL)"
        )
        conn.executemany(
            "INSERT INTO income_monthly(month, category, amount_cad) VALUES (?, ?, ?)",
            [
                ("2026-01", "Salary", 7000.0),
                ("2026-02", "Salary", 8000.0),
                ("2026-01", "Side", 500.0),
            ],
        )
        conn.commit()
    finally:
        conn.close()

    estimates = repository_module.compute_income_estimates(db_path, max_lookback_months=12)
    assert estimates["Salary"] == 7500.0
    assert estimates["Side"] == 500.0


