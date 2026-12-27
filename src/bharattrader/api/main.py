from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from bharattrader.options.risk import size_long_option_buy

app = FastAPI(
    title="BharatTrader AI API",
    version="0.2.0",
    description="Indian market research and paper-trading API. Live order execution is disabled.",
)


class OptionSizingRequest(BaseModel):
    option_type: str = Field(pattern="^(CE|PE|ce|pe)$")
    premium: float = Field(gt=0)
    lot_size: int = Field(gt=0)
    risk_budget_inr: float = Field(gt=0)


@app.get("/health", tags=["system"])
def health() -> dict[str, str | bool]:
    return {
        "status": "ok",
        "service": "bharattrader-api",
        "trading_mode": "paper",
        "live_orders_enabled": False,
    }


@app.get("/ml/status", tags=["machine-learning"])
def ml_status() -> dict[str, str | bool]:
    return {
        "status": "baseline_code_ready",
        "model_loaded": False,
        "trained_on_real_market_data": False,
        "live_predictions_enabled": False,
        "message": "No market-data-backed model has been trained or validated yet.",
    }


@app.post("/options/size", tags=["options"])
def option_buy_sizing(request: OptionSizingRequest) -> dict:
    try:
        sizing = size_long_option_buy(
            option_type=request.option_type,
            premium=request.premium,
            lot_size=request.lot_size,
            risk_budget_inr=request.risk_budget_inr,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    result = sizing.__dict__.copy()
    result["trade_allowed"] = sizing.lots >= 1
    result["execution_mode"] = "paper"
    result["fees_and_slippage_included"] = False
    return result
