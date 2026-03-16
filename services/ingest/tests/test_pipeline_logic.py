import json
from decimal import Decimal
from pathlib import Path

from ingest import pipeline


def _stub_query_rows(monkeypatch, rows) -> None:
    monkeypatch.setattr(pipeline, "run_query", lambda *_args, **_kwargs: rows)
    monkeypatch.setattr(pipeline, "parse_rows", lambda raw: raw)


def test_completed_pair_links_requires_both_sides_and_currency_match(monkeypatch, tmp_path: Path) -> None:
    _stub_query_rows(
        monkeypatch,
        [
            ("Expenses:Medical", "pair-a", "CAD", "100.00"),
            ("Income:Reimbursements", "pair-a", "CAD", "-100.00"),
            ("Expenses:Medical", "pair-only-expense", "CAD", "90.00"),
            ("Income:Reimbursements", "pair-only-income", "CAD", "-90.00"),
            ("Expenses:Medical", "pair-usd", "USD", "100.00"),
            ("Income:Reimbursements", "pair-usd", "USD", "-100.00"),
            ("Expenses:Medical", "pair-tolerance", "CAD", "100.00"),
            ("Income:Reimbursements", "pair-tolerance", "CAD", "-99.995"),
        ],
    )

    completed = pipeline._completed_pair_links(tmp_path / "dummy.beancount", base_currency="CAD")
    assert completed == {"pair-a", "pair-tolerance"}


def test_compute_monthly_spending_filters_currency_and_pair_links(monkeypatch, tmp_path: Path) -> None:
    _stub_query_rows(
        monkeypatch,
        [
            (2026, 1, "Expenses:Housing:Rent", "CAD", "1500.00", ""),
            (2026, 1, "Expenses:Travel-Flights", "CAD", "250.00", ""),
            (2026, 1, "Expenses:Housing:Rent", "CAD", "75.00", "pair-skip"),
            (2026, 2, "Expenses:Housing:Rent", "CAD", "1600.00", ""),
            (2026, 2, "Expenses:Housing:Rent", "USD", "1800.00", ""),
        ],
    )

    config_file = tmp_path / "budget.json"
    config_file.write_text(
        json.dumps(
            {
                "base_currency": "CAD",
                "expense_rules": [{"category": "Housing", "account_regex": "^Expenses:Housing:"}],
            }
        )
    )

    monthly, months, _ = pipeline.compute_monthly_spending(
        tmp_path / "dummy.beancount",
        config_file,
        excluded_pair_links={"pair-skip"},
    )

    assert months == ["2026-01", "2026-02"]
    assert monthly["2026-01"]["Housing"] == Decimal("1500.00")
    assert monthly["2026-01"]["Travel Flights"] == Decimal("250.00")
    assert monthly["2026-02"]["Housing"] == Decimal("1600.00")


def test_compute_monthly_income_and_postings_flip_sign_and_fallback(monkeypatch, tmp_path: Path) -> None:
    income_rows = [
        (2026, 1, "Income:Salary", "CAD", "-3000.00", ""),
        (2026, 1, "Income:Side-Hustle", "CAD", "-500.00", ""),
        (2026, 1, "Income:Reimbursements", "CAD", "-200.00", "pair-skip"),
        (2026, 1, "Income:Salary", "USD", "-100.00", ""),
    ]
    _stub_query_rows(monkeypatch, income_rows)

    config_file = tmp_path / "budget.json"
    config_file.write_text(
        json.dumps(
            {
                "base_currency": "CAD",
                "income_rules": [{"category": "Salary", "account_regex": "^Income:Salary$"}],
            }
        )
    )

    monthly, months, _ = pipeline.compute_monthly_income(
        tmp_path / "dummy.beancount",
        config_file,
        excluded_pair_links={"pair-skip"},
    )
    assert months == ["2026-01"]
    assert monthly["2026-01"]["Salary"] == Decimal("3000.00")
    assert monthly["2026-01"]["Side Hustle"] == Decimal("500.00")

    posting_rows = [
        (2026, 1, "2026-01-15", "Income:Salary", "Employer", "Payroll", "CAD", "-2500.00", ""),
        (2026, 1, "2026-01-20", "Income:Reimbursements", "Employer", "Expense repay", "CAD", "-400.00", "pair-skip"),
    ]
    _stub_query_rows(monkeypatch, posting_rows)
    postings = pipeline.compute_income_postings(
        tmp_path / "dummy.beancount",
        config_file,
        excluded_pair_links={"pair-skip"},
    )
    assert postings == [("2026-01", "Salary", "2026-01-15", "Employer", "Payroll", Decimal("2500.00"))]


def test_compute_budget_suggestions_uses_lookback_window() -> None:
    monthly = {
        "2026-01": {"Groceries": Decimal("600.00"), "Transport": Decimal("100.00")},
        "2026-02": {"Groceries": Decimal("750.00"), "Transport": Decimal("150.00")},
        "2026-03": {"Groceries": Decimal("900.00"), "Transport": Decimal("200.00")},
    }
    target_month, suggestions = pipeline.compute_budget_suggestions(monthly, ["2026-01", "2026-02", "2026-03"], 2)
    assert target_month == "2026-04"
    assert suggestions["Groceries"] == Decimal("825.00")
    assert suggestions["Transport"] == Decimal("175.00")


def test_compute_liability_payments_only_positive_amounts(monkeypatch, tmp_path: Path) -> None:
    _stub_query_rows(
        monkeypatch,
        [
            # Positive = debt payment
            (2026, 1, "Liabilities:Mortgage", "CAD", "2000.00"),
            # Negative = new debt / balance increase — should be excluded
            (2026, 1, "Liabilities:Mortgage", "CAD", "-500.00"),
            # Car loan payment
            (2026, 1, "Liabilities:Car-Loan", "CAD", "500.00"),
            # Wrong currency
            (2026, 1, "Liabilities:Mortgage", "USD", "100.00"),
            # Zero amount — excluded
            (2026, 1, "Liabilities:Other", "CAD", "0"),
        ],
    )

    config_file = tmp_path / "budget.json"
    config_file.write_text(
        json.dumps(
            {
                "base_currency": "CAD",
                "liability_payment_rules": [
                    {"category": "Mortgage", "account_regex": "^Liabilities:Mortgage"},
                    {"category": "Car Loan", "account_regex": "^Liabilities:Car-Loan"},
                ],
            }
        )
    )

    monthly, months = pipeline.compute_liability_payments(
        tmp_path / "dummy.beancount",
        config_file,
    )

    assert months == ["2026-01"]
    assert monthly["2026-01"]["Mortgage"] == Decimal("2000.00")
    assert monthly["2026-01"]["Car Loan"] == Decimal("500.00")
    # Negative amount should NOT appear
    assert "Other" not in monthly["2026-01"]


def test_compute_liability_payment_postings_filters_negative(monkeypatch, tmp_path: Path) -> None:
    _stub_query_rows(
        monkeypatch,
        [
            (2026, 1, "2026-01-01", "Liabilities:Mortgage", "Bank", "Payment", "CAD", "2000.00"),
            (2026, 1, "2026-01-15", "Liabilities:Mortgage", "Bank", "Adjustment", "CAD", "-100.00"),
        ],
    )

    config_file = tmp_path / "budget.json"
    config_file.write_text(
        json.dumps(
            {
                "base_currency": "CAD",
                "liability_payment_rules": [
                    {"category": "Mortgage", "account_regex": "^Liabilities:Mortgage"},
                ],
            }
        )
    )

    postings = pipeline.compute_liability_payment_postings(
        tmp_path / "dummy.beancount",
        config_file,
    )

    assert len(postings) == 1
    assert postings[0] == ("2026-01", "Mortgage", "2026-01-01", "Bank", "Payment", Decimal("2000.00"))


def test_liability_category_matching_with_rules(monkeypatch, tmp_path: Path) -> None:
    _stub_query_rows(
        monkeypatch,
        [
            (2026, 1, "Liabilities:Car-Loan", "CAD", "500.00"),
            (2026, 1, "Liabilities:StudentDebt", "CAD", "300.00"),
        ],
    )

    config_file = tmp_path / "budget.json"
    config_file.write_text(
        json.dumps(
            {
                "base_currency": "CAD",
                "liability_payment_rules": [
                    {"category": "Car Loan", "account_regex": "^Liabilities:Car-Loan"},
                ],
            }
        )
    )

    monthly, months = pipeline.compute_liability_payments(
        tmp_path / "dummy.beancount",
        config_file,
    )

    assert monthly["2026-01"]["Car Loan"] == Decimal("500.00")
    # Unmatched liabilities (no rule) are skipped to avoid double-counting credit card payments
    assert "StudentDebt" not in monthly["2026-01"]


def test_compute_forecast_handles_empty_and_non_empty_history() -> None:
    empty_points, empty_assumptions = pipeline.compute_forecast({}, [], months_ahead=4, lookback_months=12)
    assert empty_points == []
    assert "No historical spending months available." in empty_assumptions["notes"]

    monthly = {
        "2025-09": {"Core": Decimal("2500.00")},
        "2025-10": {"Core": Decimal("2600.00")},
        "2025-11": {"Core": Decimal("2550.00")},
        "2025-12": {"Core": Decimal("2700.00")},
        "2026-01": {"Core": Decimal("2650.00")},
        "2026-02": {"Core": Decimal("2750.00")},
    }
    points, assumptions = pipeline.compute_forecast(
        monthly,
        ["2025-09", "2025-10", "2025-11", "2025-12", "2026-01", "2026-02"],
        months_ahead=3,
        lookback_months=6,
    )
    assert len(points) == 3
    assert [month for month, *_ in points] == ["2026-03", "2026-04", "2026-05"]
    assert assumptions["lookback_months"] == 6
    assert assumptions["history_window"] == {"from": "2025-09", "to": "2026-02"}
