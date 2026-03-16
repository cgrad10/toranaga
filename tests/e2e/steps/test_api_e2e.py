from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import requests
from pytest_bdd import given, parsers, scenario, then, when


@scenario("api_health_and_schema.feature", "Health reports schema not ready before refresh")
def test_api_health_schema_not_ready() -> None:
    pass


@scenario("api_health_and_schema.feature", "Refreshing ingest makes analytics endpoints ready")
def test_api_ingest_refresh_enables_analytics() -> None:
    pass


@scenario("api_seed_lifecycle.feature", "Create and refresh a local path seed")
def test_api_seed_lifecycle() -> None:
    pass


@scenario("api_cashflow_and_income.feature", "Income and cashflow endpoints return populated timelines")
def test_api_income_and_cashflow_timeline() -> None:
    pass


@scenario("api_forecast_v2.feature", "Update horizon and read projection outputs")
def test_api_forecast_v2_update_and_projection() -> None:
    pass


def _resolve_tokens(raw: str, state: dict[str, Any]) -> str:
    def _replace(match: re.Match[str]) -> str:
        key = match.group(1)
        return str(state.get(key, match.group(0)))

    return re.sub(r"{([^{}]+)}", _replace, raw)


def _json_field(payload: Any, field_path: str) -> Any:
    current = payload
    for part in field_path.split("."):
        if isinstance(current, list):
            current = current[int(part)]
        elif isinstance(current, dict):
            current = current[part]
        else:
            raise KeyError(f"unable to resolve path '{field_path}' at '{part}'")
    return current


def _refresh_ingest(run_ingest) -> None:
    run_ingest("init-db")
    run_ingest("refresh")


@given("the beancount sample runtime is running")
def given_runtime(runtime) -> None:
    assert runtime.api_base_url.startswith("http://127.0.0.1:")


@given("I run the ingest refresh command")
@when("I run the ingest refresh command")
def given_run_ingest_refresh(run_ingest) -> None:
    _refresh_ingest(run_ingest)


@given("I have a temporary local ledger file for seed creation")
def given_local_seed_ledger(tmp_path: Path, e2e_state: dict[str, Any]) -> None:
    ledger_path = tmp_path / "seed-e2e.beancount"
    ledger_path.write_text(
        "\n".join(
            [
                "2026-01-01 open Assets:Cash CAD",
                "2026-01-01 open Income:Salary CAD",
                "2026-01-15 * \"Employer\" \"Payroll\"",
                "  Assets:Cash 2000 CAD",
                "  Income:Salary",
                "",
            ]
        ),
        encoding="utf-8",
    )
    e2e_state["seed_ledger_path"] = str(ledger_path)


@when(parsers.parse('I request GET "{path}"'))
def when_get(path: str, runtime, e2e_state: dict[str, Any]) -> None:
    resolved_path = _resolve_tokens(path, e2e_state)
    response = requests.get(f"{runtime.api_base_url}{resolved_path}", timeout=15)
    e2e_state["last_response"] = response


@when(parsers.parse('I request POST "{path}"'))
def when_post(path: str, runtime, e2e_state: dict[str, Any]) -> None:
    resolved_path = _resolve_tokens(path, e2e_state)
    response = requests.post(f"{runtime.api_base_url}{resolved_path}", timeout=30)
    e2e_state["last_response"] = response


@when("I create a seed from the temporary ledger file")
def when_create_seed(runtime, e2e_state: dict[str, Any]) -> None:
    payload = {
        "source_type": "local_path",
        "entry_file": e2e_state["seed_ledger_path"],
        "base_currency": "CAD",
    }
    response = requests.post(f"{runtime.api_base_url}/v1/seeds", json=payload, timeout=30)
    e2e_state["last_response"] = response
    if response.ok:
        e2e_state["created_seed_id"] = response.json()["seed"]["seed_id"]


@when(parsers.parse("I update forecast horizon to {months:d} months"))
def when_update_forecast_horizon(months: int, runtime, e2e_state: dict[str, Any]) -> None:
    settings_response = requests.get(f"{runtime.api_base_url}/forecast/v2/settings", timeout=15)
    settings_response.raise_for_status()
    settings_payload = settings_response.json()["settings"]
    settings_payload["default_horizon_months"] = months
    update_response = requests.put(
        f"{runtime.api_base_url}/forecast/v2/settings",
        json=settings_payload,
        timeout=20,
    )
    e2e_state["last_response"] = update_response


@then(parsers.parse("the response status should be {status:d}"))
def then_status(status: int, e2e_state: dict[str, Any]) -> None:
    response = e2e_state["last_response"]
    assert response.status_code == status, response.text


@then(parsers.parse('the response JSON field "{field_path}" should be true'))
def then_field_true(field_path: str, e2e_state: dict[str, Any]) -> None:
    payload = e2e_state["last_response"].json()
    assert _json_field(payload, field_path) is True


@then(parsers.parse('the response JSON field "{field_path}" should be false'))
def then_field_false(field_path: str, e2e_state: dict[str, Any]) -> None:
    payload = e2e_state["last_response"].json()
    assert _json_field(payload, field_path) is False


@then(parsers.parse('the response JSON field "{field_path}" should equal "{expected}"'))
def then_field_equals_string(field_path: str, expected: str, e2e_state: dict[str, Any]) -> None:
    payload = e2e_state["last_response"].json()
    resolved_expected = _resolve_tokens(expected, e2e_state)
    assert str(_json_field(payload, field_path)) == resolved_expected


@then(parsers.parse('the response JSON field "{field_path}" should equal {expected:d}'))
def then_field_equals_int(field_path: str, expected: int, e2e_state: dict[str, Any]) -> None:
    payload = e2e_state["last_response"].json()
    assert int(_json_field(payload, field_path)) == expected


@then(parsers.parse('the response JSON field "{field_path}" should be a number'))
def then_field_number(field_path: str, e2e_state: dict[str, Any]) -> None:
    payload = e2e_state["last_response"].json()
    value = _json_field(payload, field_path)
    assert isinstance(value, (int, float))


@then(parsers.parse('the response JSON list "{field_path}" should not be empty'))
def then_list_non_empty(field_path: str, e2e_state: dict[str, Any]) -> None:
    payload = e2e_state["last_response"].json()
    value = _json_field(payload, field_path)
    assert isinstance(value, list)
    assert len(value) > 0


@then(parsers.parse('the response JSON list "{field_path}" should have length {size:d}'))
def then_list_length(field_path: str, size: int, e2e_state: dict[str, Any]) -> None:
    payload = e2e_state["last_response"].json()
    value = _json_field(payload, field_path)
    assert isinstance(value, list)
    assert len(value) == size


@then(parsers.parse('each item in response JSON list "{field_path}" should contain keys "{keys_csv}"'))
def then_each_item_has_keys(field_path: str, keys_csv: str, e2e_state: dict[str, Any]) -> None:
    payload = e2e_state["last_response"].json()
    value = _json_field(payload, field_path)
    expected_keys = [key.strip() for key in keys_csv.split(",") if key.strip()]
    assert isinstance(value, list)
    assert len(value) > 0
    for item in value:
        assert isinstance(item, dict)
        for key in expected_keys:
            assert key in item


@then(parsers.parse('the response JSON list "{field_path}" should contain scenario keys "{keys_csv}"'))
def then_scenario_keys(field_path: str, keys_csv: str, e2e_state: dict[str, Any]) -> None:
    payload = e2e_state["last_response"].json()
    scenarios = _json_field(payload, field_path)
    assert isinstance(scenarios, list)
    expected = {key.strip() for key in keys_csv.split(",") if key.strip()}
    actual = {str(item.get("scenario_key")) for item in scenarios if isinstance(item, dict)}
    assert expected.issubset(actual)
