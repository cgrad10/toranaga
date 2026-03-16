from __future__ import annotations

import time
from typing import Any

import requests
from pytest_bdd import given, parsers, scenario, then, when
from playwright.sync_api import TimeoutError as PlaywrightTimeoutError


@scenario("web_dashboard_smoke.feature", "User opens dashboard and switches time range")
def test_web_dashboard_smoke() -> None:
    pass


@scenario("web_forecast_settings.feature", "User changes horizon and saves settings from web plan tab")
def test_web_forecast_settings_persist() -> None:
    pass


@scenario("web_monthly_review.feature", "User opens the monthly review and sees status, flags, and scenario outcomes")
def test_web_monthly_review() -> None:
    pass


@given("the beancount runtime and web app are running")
def given_web_runtime(web_runtime: dict[str, str]) -> None:
    assert web_runtime["web_url"].startswith("http://127.0.0.1:")


@given("I run the ingest refresh command")
@when("I run the ingest refresh command")
def when_run_ingest_refresh(run_ingest) -> None:
    run_ingest("init-db")
    run_ingest("refresh")


@when("I open the web dashboard")
def when_open_dashboard(browser_page, web_runtime: dict[str, str]) -> None:
    browser_page.goto(web_runtime["dashboard_url"], wait_until="domcontentloaded", timeout=120_000)


@then(parsers.parse('I should see the element with test id "{test_id}"'))
def then_see_element(browser_page, test_id: str) -> None:
    locator = browser_page.locator(f"[data-testid='{test_id}']")
    try:
        locator.first.wait_for(state="visible", timeout=30_000)
    except PlaywrightTimeoutError as exc:
        body_text = browser_page.locator("body").inner_text(timeout=2_000)
        raise AssertionError(
            f"timed out waiting for test id '{test_id}'. page text snippet:\n{body_text[:1200]}"
        ) from exc


@when(parsers.parse('I click the element with test id "{test_id}"'))
def when_click_element(browser_page, test_id: str) -> None:
    locator = browser_page.locator(f"[data-testid='{test_id}']").first
    locator.wait_for(state="visible", timeout=30_000)
    locator.click(timeout=30_000)


@then(parsers.parse('the element with test id "{test_id}" should be selected'))
def then_element_selected(browser_page, test_id: str) -> None:
    locator = browser_page.locator(f"[data-testid='{test_id}']").first
    locator.wait_for(state="visible", timeout=30_000)
    deadline = time.time() + 10
    while time.time() < deadline:
        selected = locator.get_attribute("aria-selected")
        pressed = locator.get_attribute("aria-pressed")
        if selected == "true" or pressed == "true":
            return
        time.sleep(0.25)
    raise AssertionError(f"expected '{test_id}' to be selected")


@when(parsers.parse('I fill the input with test id "{test_id}" with "{value}"'))
def when_fill_input(browser_page, test_id: str, value: str) -> None:
    locator = browser_page.locator(f"[data-testid='{test_id}']").first
    locator.wait_for(state="visible", timeout=30_000)
    locator.fill(value, timeout=30_000)


@then(parsers.parse('the forecast save button should eventually show "{expected_text}"'))
def then_save_button_text(browser_page, expected_text: str) -> None:
    locator = browser_page.locator("[data-testid='e2e-forecast-save']").first
    deadline = time.time() + 30
    while time.time() < deadline:
        if expected_text in locator.inner_text(timeout=5_000):
            return
        time.sleep(0.5)
    raise AssertionError(f"save button did not show '{expected_text}'")


@then(parsers.parse("the API forecast horizon should eventually equal {months:d}"))
def then_api_forecast_horizon(runtime, months: int) -> None:
    deadline = time.time() + 30
    last_payload: dict[str, Any] | None = None
    while time.time() < deadline:
        response = requests.get(f"{runtime.api_base_url}/forecast/v2/settings", timeout=10)
        response.raise_for_status()
        payload = response.json()
        last_payload = payload
        if int(payload["settings"]["default_horizon_months"]) == months:
            return
        time.sleep(0.5)
    raise AssertionError(f"default_horizon_months did not become {months}. last payload={last_payload}")
