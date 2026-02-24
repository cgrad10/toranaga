import json
from pathlib import Path

from ingest.pipeline import compute_monthly_income


def test_income_excludes_completed_pair_links(tmp_path: Path) -> None:
    ledger_file = tmp_path / "ledger.beancount"
    config_file = tmp_path / "budget.json"

    ledger_file.write_text(
        "\n".join(
            [
                "2025-01-01 open Assets:Cash CAD",
                "2025-01-01 open Income:Salary CAD",
                "2025-01-01 open Income:Reimbursements CAD",
                "",
                "2025-01-10 * \"Employer\" \"Payroll\"",
                "  Assets:Cash 1000 CAD",
                "  Income:Salary",
                "",
                "2025-01-15 * \"Company\" \"Expense repay\" ^pair-sample",
                "  Assets:Cash 500 CAD",
                "  Income:Reimbursements",
            ]
        )
        + "\n"
    )

    config_file.write_text(
        json.dumps(
            {
                "base_currency": "CAD",
                "income_rules": [
                    {"category": "Salary", "account_regex": "^Income:Salary$"},
                    {"category": "Reimbursements", "account_regex": "^Income:Reimbursements$"},
                ],
            }
        )
    )

    monthly, months, _ = compute_monthly_income(
        ledger_file,
        config_file,
        excluded_pair_links={"pair-sample"},
    )

    assert months == ["2025-01"]
    assert float(monthly["2025-01"]["Salary"]) == 1000.0
    assert "Reimbursements" not in monthly["2025-01"]
