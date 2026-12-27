from fastapi import FastAPI

app = FastAPI(
    title="BharatTrader AI API",
    version="0.1.0",
    description="Market research and paper-trading API. Live order execution is disabled.",
)


@app.get("/health", tags=["system"])
def health() -> dict[str, str | bool]:
    """Return process health and explicitly report paper-only mode."""
    return {
        "status": "ok",
        "service": "bharattrader-api",
        "trading_mode": "paper",
        "live_orders_enabled": False,
    }
