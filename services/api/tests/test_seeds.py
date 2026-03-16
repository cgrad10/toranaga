import subprocess
from pathlib import Path

from fastapi.testclient import TestClient

import app.main as main_module


def test_seed_create_list_get_and_refresh(monkeypatch, tmp_path: Path) -> None:
    db_path = tmp_path / "seed-test.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")
    ledger_entry = tmp_path / "main.beancount"
    ledger_entry.write_text("2026-01-01 open Assets:Cash CAD\n")

    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))

    captured_env: dict[str, str] = {}

    def fake_refresh(extra_env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
        if extra_env:
            captured_env.update(extra_env)
        return subprocess.CompletedProcess(args=["refresh"], returncode=0, stdout="ok", stderr="")

    monkeypatch.setattr(main_module, "_run_refresh_subprocess", fake_refresh)

    with TestClient(main_module.app) as client:
        create_response = client.post(
            "/v1/seeds",
            json={
                "source_type": "local_path",
                "entry_file": str(ledger_entry),
                "base_currency": "CAD",
            },
        )
        assert create_response.status_code == 200
        seed = create_response.json()["seed"]
        seed_id = seed["seed_id"]
        assert seed["status"] == "ready"
        assert seed["source_type"] == "local_path"
        assert seed["entry_file"] == str(ledger_entry.resolve())

        list_response = client.get("/v1/seeds")
        assert list_response.status_code == 200
        assert len(list_response.json()["seeds"]) == 1

        get_response = client.get(f"/v1/seeds/{seed_id}")
        assert get_response.status_code == 200
        assert get_response.json()["seed"]["seed_id"] == seed_id

        refresh_response = client.post(f"/v1/seeds/{seed_id}/refresh")
        assert refresh_response.status_code == 200
        assert refresh_response.json()["ok"] is True
        assert refresh_response.json()["seed"]["status"] == "active"
        assert captured_env["BEANCOUNT_SOURCE_MODE"] == "local_path"
        assert captured_env["BEANCOUNT_LEDGER_ENTRY"] == str(ledger_entry.resolve())


def test_seed_create_rejects_missing_local_entry(monkeypatch, tmp_path: Path) -> None:
    db_path = tmp_path / "seed-test.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")

    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))

    with TestClient(main_module.app) as client:
        response = client.post(
            "/v1/seeds",
            json={
                "source_type": "local_path",
                "entry_file": str(tmp_path / "missing.beancount"),
            },
        )
        assert response.status_code == 422


def test_seed_refresh_failure_sets_error_status(monkeypatch, tmp_path: Path) -> None:
    db_path = tmp_path / "seed-test.db"
    forecast_json_path = tmp_path / "forecast.json"
    forecast_json_path.write_text("{}")
    ledger_entry = tmp_path / "main.beancount"
    ledger_entry.write_text("2026-01-01 open Assets:Cash CAD\n")

    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))
    monkeypatch.setenv("BEANCOUNT_FORECAST_CONFIG", str(forecast_json_path))

    def fake_refresh(_extra_env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess(
            args=["refresh"],
            returncode=2,
            stdout="",
            stderr="refresh failed because ingest errored",
        )

    monkeypatch.setattr(main_module, "_run_refresh_subprocess", fake_refresh)

    with TestClient(main_module.app) as client:
        create_response = client.post(
            "/v1/seeds",
            json={
                "source_type": "local_path",
                "entry_file": str(ledger_entry),
                "base_currency": "CAD",
            },
        )
        assert create_response.status_code == 200
        seed_id = create_response.json()["seed"]["seed_id"]

        refresh_response = client.post(f"/v1/seeds/{seed_id}/refresh")
        assert refresh_response.status_code == 200
        payload = refresh_response.json()
        assert payload["ok"] is False
        assert payload["seed"]["status"] == "error"
        assert "refresh failed because ingest errored" in payload["seed"]["last_error"]
