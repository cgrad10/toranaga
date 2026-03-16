import app.main as main_module
from fastapi.testclient import TestClient


def test_health_endpoint() -> None:
    with TestClient(main_module.app) as client:
        response = client.get("/health")
        assert response.status_code == 200
        payload = response.json()
        assert "ok" in payload
        assert "db_path" in payload
        assert "projection_excluded_pair_links_count" in payload
        assert "schema_ready" in payload
        assert "missing_tables" in payload
        assert "setup_hint" in payload


def test_missing_ingest_schema_returns_503_with_diagnostics(monkeypatch, tmp_path) -> None:
    db_path = tmp_path / "missing-schema.db"

    monkeypatch.setenv("BEANCOUNT_APP_DB", str(db_path))

    with TestClient(main_module.app) as client:
        health_response = client.get("/health")
        assert health_response.status_code == 200
        health_payload = health_response.json()
        assert health_payload["schema_ready"] is False
        assert "net_worth_daily" in health_payload["missing_tables"]
        assert health_payload["setup_hint"]

        analytics_response = client.get("/net-worth")
        assert analytics_response.status_code == 503
        payload = analytics_response.json()
        assert payload["code"] == "INGEST_SCHEMA_NOT_READY"
        assert "net_worth_daily" in payload["missing_tables"]
        assert "Run `npm run setup`" in payload["detail"]

        seeds_response = client.get("/v1/seeds")
        assert seeds_response.status_code == 200


def test_lifespan_starts_and_stops_scheduler_when_periodic_refresh_enabled(monkeypatch) -> None:
    events: list[tuple[str, int | bool]] = []

    class FakeScheduler:
        def __init__(self, *, timezone: str) -> None:
            events.append(("timezone", timezone == "UTC"))

        def add_job(self, fn, trigger: str, *, minutes: int) -> None:
            events.append(("add_job", trigger == "interval"))
            events.append(("minutes", minutes))
            events.append(("job_fn", fn is main_module.run_refresh_job))

        def start(self) -> None:
            events.append(("start", True))

        def shutdown(self, *, wait: bool) -> None:
            events.append(("shutdown_wait", wait))

    monkeypatch.setattr(main_module, "_scheduler", None)
    monkeypatch.setattr(main_module, "periodic_refresh_enabled", lambda: True)
    monkeypatch.setattr(main_module, "periodic_refresh_minutes", lambda: 7)
    monkeypatch.setattr(main_module, "BackgroundScheduler", FakeScheduler)

    with TestClient(main_module.app):
        assert main_module._scheduler is not None

    assert main_module._scheduler is None
    assert ("timezone", True) in events
    assert ("add_job", True) in events
    assert ("minutes", 7) in events
    assert ("job_fn", True) in events
    assert ("start", True) in events
    assert ("shutdown_wait", False) in events
