from fastapi.testclient import TestClient

from bharattrader.api.main import app

client = TestClient(app)


def test_health_reports_paper_only_mode() -> None:
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "service": "bharattrader-api",
        "trading_mode": "paper",
        "live_orders_enabled": False,
    }
