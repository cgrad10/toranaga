from fastapi.testclient import TestClient

from app.main import app


def test_health_endpoint() -> None:
    client = TestClient(app)
    response = client.get("/health")
    assert response.status_code == 200
    payload = response.json()
    assert "ok" in payload
    assert "db_path" in payload
    assert "projection_excluded_pair_links_count" in payload
