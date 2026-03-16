from __future__ import annotations

import os
import socket
import subprocess
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable
from urllib.parse import quote

import pytest
import requests


@dataclass
class RuntimeContext:
    repo_root: Path
    api_base_url: str
    api_env: dict[str, str]
    db_path: Path
    ledger_path: Path
    budget_config_path: Path
    forecast_config_path: Path
    ingest_python: Path
    api_python: Path


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _wait_for_http(url: str, timeout_seconds: float = 60.0) -> None:
    started = time.time()
    last_error: Exception | None = None
    while time.time() - started < timeout_seconds:
        try:
            response = requests.get(url, timeout=2.0)
            if response.status_code < 500:
                return
        except Exception as exc:  # pragma: no cover - network polling
            last_error = exc
        time.sleep(0.5)
    if last_error:
        raise RuntimeError(f"Timed out waiting for {url}: {last_error}") from last_error
    raise RuntimeError(f"Timed out waiting for {url}")


def _stop_process(proc: subprocess.Popen[str]) -> None:
    if proc.poll() is not None:
        return
    proc.terminate()
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=5)


@pytest.fixture
def e2e_state() -> dict[str, Any]:
    return {}


@pytest.fixture
def runtime(tmp_path: Path) -> RuntimeContext:
    repo_root = Path(__file__).resolve().parents[2]
    api_python = repo_root / "services" / "api" / ".venv" / "bin" / "python"
    ingest_python = repo_root / "services" / "ingest" / ".venv" / "bin" / "python"

    if not api_python.exists():
        pytest.skip(f"missing API venv python at {api_python}")
    if not ingest_python.exists():
        pytest.skip(f"missing ingest venv python at {ingest_python}")

    api_port = _find_free_port()
    api_base_url = f"http://127.0.0.1:{api_port}"

    db_path = tmp_path / "app.db"
    ledger_path = repo_root / "examples" / "seed-ledger" / "main.beancount"
    budget_config_path = repo_root / "config" / "defaults" / "budget.json"
    forecast_config_path = repo_root / "config" / "defaults" / "forecast.json"

    api_env = os.environ.copy()
    api_env.update(
        {
            "BEANCOUNT_APP_DB": str(db_path),
            "BEANCOUNT_LEDGER_ENTRY": str(ledger_path),
            "BEANCOUNT_BUDGET_CONFIG": str(budget_config_path),
            "BEANCOUNT_FORECAST_CONFIG": str(forecast_config_path),
            "BEANCOUNT_INGEST_ROOT": str(repo_root / "services" / "ingest"),
            "BEANCOUNT_REFRESH_WORKDIR": str(repo_root / "services" / "ingest"),
            "BEANCOUNT_REFRESH_CMD": f"{ingest_python} -m ingest.cli refresh",
            "BEANCOUNT_PERIODIC_REFRESH": "false",
        }
    )

    api_log = tmp_path / "api.log"
    with api_log.open("w", encoding="utf-8") as log_fp:
        proc = subprocess.Popen(
            [
                str(api_python),
                "-m",
                "uvicorn",
                "app.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                str(api_port),
            ],
            cwd=repo_root / "services" / "api",
            env=api_env,
            stdout=log_fp,
            stderr=subprocess.STDOUT,
            text=True,
        )
    try:
        _wait_for_http(f"{api_base_url}/health", timeout_seconds=60.0)
        yield RuntimeContext(
            repo_root=repo_root,
            api_base_url=api_base_url,
            api_env=api_env,
            db_path=db_path,
            ledger_path=ledger_path,
            budget_config_path=budget_config_path,
            forecast_config_path=forecast_config_path,
            ingest_python=ingest_python,
            api_python=api_python,
        )
    finally:
        _stop_process(proc)


@pytest.fixture
def run_ingest(runtime: RuntimeContext) -> Callable[[str], None]:
    def _run(command: str) -> None:
        proc = subprocess.run(
            [str(runtime.ingest_python), "-m", "ingest.cli", command],
            cwd=runtime.repo_root / "services" / "ingest",
            env=runtime.api_env,
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode != 0:
            raise AssertionError(
                f"ingest command failed ({command})\nstdout:\n{proc.stdout}\nstderr:\n{proc.stderr}"
            )

    return _run


@pytest.fixture
def web_runtime(runtime: RuntimeContext, tmp_path: Path) -> dict[str, str]:
    web_port = _find_free_port()
    web_url = f"http://127.0.0.1:{web_port}"
    dashboard_url = f"{web_url}/?apiBaseUrl={quote(runtime.api_base_url, safe='')}"

    web_env = os.environ.copy()
    web_env.update(
        {
            "CI": "1",
            "EXPO_NO_TELEMETRY": "1",
            "EXPO_PUBLIC_API_BASE_URL": runtime.api_base_url,
        }
    )

    web_log = tmp_path / "web.log"
    with web_log.open("w", encoding="utf-8") as log_fp:
        proc = subprocess.Popen(
            [
                "npm",
                "--workspace",
                "apps/web",
                "run",
                "dev",
                "--",
                "--non-interactive",
                "--port",
                str(web_port),
            ],
            cwd=runtime.repo_root,
            env=web_env,
            stdout=log_fp,
            stderr=subprocess.STDOUT,
            text=True,
        )

    try:
        _wait_for_http(web_url, timeout_seconds=120.0)
        yield {"web_url": web_url, "dashboard_url": dashboard_url}
    finally:
        _stop_process(proc)


@pytest.fixture
def browser_page(web_runtime: dict[str, str]):
    try:
        from playwright.sync_api import sync_playwright
    except ModuleNotFoundError:
        pytest.skip("playwright is not installed")

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        page = browser.new_page()
        try:
            yield page
        finally:
            browser.close()
