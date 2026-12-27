from fastapi.testclient import TestClient

from bharattrader.api.main import app

client = TestClient(app)


def test_ml_status_does_not_claim_untrained_model_is_live() -> None:
    response = client.get("/ml/status")
    assert response.status_code == 200
    payload = response.json()
    assert payload["model_loaded"] is False
    assert payload["trained_on_real_market_data"] is False
    assert payload["live_predictions_enabled"] is False


def test_option_sizing_endpoint_is_paper_only_and_lot_aware() -> None:
    response = client.post("/options/size", json={
        "option_type": "CE",
        "premium": 125,
        "lot_size": 25,
        "risk_budget_inr": 10000,
    })
    assert response.status_code == 200
    payload = response.json()
    assert payload["quantity"] == 75
    assert payload["premium_at_risk"] == 9375
    assert payload["trade_allowed"] is True
    assert payload["execution_mode"] == "paper"
    assert payload["fees_and_slippage_included"] is False


def test_option_sizing_rejects_option_selling() -> None:
    response = client.post("/options/size", json={
        "option_type": "SELL_CE",
        "premium": 100,
        "lot_size": 25,
        "risk_budget_inr": 10000,
    })
    assert response.status_code == 422
