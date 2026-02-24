import sqlite3

from fastapi.testclient import TestClient

from app.main import app


def _seed_test_db(path: str) -> None:
    conn = sqlite3.connect(path)
    try:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS metadata (
              key TEXT PRIMARY KEY,
              value TEXT NOT NULL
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

            CREATE TABLE IF NOT EXISTS spending_monthly (
              month TEXT NOT NULL,
              category TEXT NOT NULL,
              amount_cad REAL NOT NULL,
              PRIMARY KEY (month, category)
            );
            """
        )

        conn.executemany(
            "INSERT INTO income_monthly(month, category, amount_cad) VALUES (?, ?, ?)",
            [
                ("2025-10", "Salary", 5000.0),
                ("2025-10", "OtherIncome", 250.0),
                ("2025-12", "Salary", 5100.0),
            ],
        )
        conn.executemany(
            "INSERT INTO income_postings(month, category, posting_date, payee, narration, amount_cad) VALUES (?, ?, ?, ?, ?, ?)",
            [
                ("2025-10", "Salary", "2025-10-15", "Employer", "Payroll", 3000.0),
                ("2025-10", "Salary", "2025-10-30", "Employer", "Payroll", 2000.0),
                ("2025-10", "OtherIncome", "2025-10-10", "Refund", "Bonus", 250.0),
            ],
        )
        conn.executemany(
            "INSERT INTO spending_monthly(month, category, amount_cad) VALUES (?, ?, ?)",
            [
                ("2025-10", "Groceries", 1000.0),
                ("2025-11", "Groceries", 1200.0),
                ("2025-12", "Groceries", 900.0),
            ],
        )
        conn.commit()
    finally:
        conn.close()


def test_income_endpoint_filters(monkeypatch, tmp_path) -> None:
    db_path = tmp_path / "api-test.db"
    _seed_test_db(str(db_path))
    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))

    client = TestClient(app)
    response = client.get("/income", params={"from": "2025-10", "to": "2025-11", "group_by": "category"})
    assert response.status_code == 200
    payload = response.json()

    assert len(payload["points"]) == 2
    assert payload["points"][0] == {"month": "2025-10", "category": "OtherIncome", "amount_cad": 250.0}
    assert payload["points"][1] == {"month": "2025-10", "category": "Salary", "amount_cad": 5000.0}


def test_income_drilldown_returns_top_and_transactions(monkeypatch, tmp_path) -> None:
    db_path = tmp_path / "api-test.db"
    _seed_test_db(str(db_path))
    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))

    client = TestClient(app)
    response = client.get("/income/drilldown", params={"month": "2025-10", "top": 1})
    assert response.status_code == 200
    payload = response.json()

    assert payload["month"] == "2025-10"
    assert payload["categories"][0]["category"] == "Salary"
    assert payload["categories"][0]["amount_cad"] == 5000.0
    assert len(payload["categories"][0]["top_transactions"]) == 1
    assert len(payload["categories"][0]["transactions"]) == 2


def test_cashflow_monthly_fills_missing_months(monkeypatch, tmp_path) -> None:
    db_path = tmp_path / "api-test.db"
    _seed_test_db(str(db_path))
    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))

    client = TestClient(app)
    response = client.get("/cashflow/monthly", params={"from": "2025-10", "to": "2025-12"})
    assert response.status_code == 200
    payload = response.json()

    assert [row["month"] for row in payload["points"]] == ["2025-10", "2025-11", "2025-12"]

    oct_row = payload["points"][0]
    nov_row = payload["points"][1]
    dec_row = payload["points"][2]

    assert oct_row["income_cad"] == 5250.0
    assert oct_row["expenses_cad"] == 1000.0
    assert oct_row["net_savings_cad"] == 4250.0
    assert abs(oct_row["savings_rate"] - (4250.0 / 5250.0)) < 1e-9

    assert nov_row["income_cad"] == 0.0
    assert nov_row["expenses_cad"] == 1200.0
    assert nov_row["net_savings_cad"] == -1200.0
    assert nov_row["savings_rate"] is None

    assert dec_row["income_cad"] == 5100.0
    assert dec_row["expenses_cad"] == 900.0
    assert dec_row["net_savings_cad"] == 4200.0
