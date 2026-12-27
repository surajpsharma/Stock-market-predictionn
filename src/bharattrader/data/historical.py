from __future__ import annotations

import time
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

import httpx

from bharattrader.data.angel_one import HistoricalCandle, normalize_historical_candles


HISTORICAL_CANDLE_URL = (
    "https://apiconnect.angelone.in/rest/secure/angelbroking/"
    "historical/v1/getCandleData"
)
IST = ZoneInfo("Asia/Kolkata")
INTERVAL_MAX_DAYS = {
    "ONE_MINUTE": 30,
    "THREE_MINUTE": 60,
    "FIVE_MINUTE": 100,
    "TEN_MINUTE": 100,
    "FIFTEEN_MINUTE": 200,
    "THIRTY_MINUTE": 200,
    "ONE_HOUR": 400,
    "ONE_DAY": 2000,
}
HISTORICAL_EXCHANGES = frozenset({"NSE", "NFO", "BSE", "BFO", "MCX"})


@dataclass(frozen=True)
class AngelOneSession:
    api_key: str
    jwt_token: str
    client_local_ip: str
    client_public_ip: str
    mac_address: str

    def __post_init__(self) -> None:
        if any(not value.strip() for value in (
            self.api_key, self.jwt_token, self.client_local_ip,
            self.client_public_ip, self.mac_address,
        )):
            raise ValueError("All Angel One session and client identity fields are required")


class AngelOneHistoricalClient:
    """Read-only historical candle client. It never exposes order endpoints."""

    def __init__(
        self,
        session: AngelOneSession,
        *,
        http_client: httpx.Client | None = None,
        minimum_request_interval_seconds: float = 1.8,
    ) -> None:
        if minimum_request_interval_seconds < 1.8:
            raise ValueError("Request pacing must be at least 1.8 seconds to respect hourly quotas")
        self.session = session
        self._client = http_client or httpx.Client(timeout=30.0)
        self._owns_client = http_client is None
        self._minimum_interval = minimum_request_interval_seconds
        self._last_request_at: float | None = None

    def close(self) -> None:
        if self._owns_client:
            self._client.close()

    def __enter__(self) -> AngelOneHistoricalClient:
        return self

    def __exit__(self, *_: Any) -> None:
        self.close()

    def fetch_candles(
        self,
        *,
        exchange: str,
        symbol_token: str,
        interval: str,
        from_date: datetime,
        to_date: datetime,
    ) -> list[HistoricalCandle]:
        exchange = exchange.upper()
        interval = interval.upper()
        if exchange not in HISTORICAL_EXCHANGES:
            raise ValueError(f"Historical candles are not documented for {exchange}")
        if interval not in INTERVAL_MAX_DAYS:
            raise ValueError(f"Unsupported historical interval: {interval}")
        if not symbol_token.strip():
            raise ValueError("symbol_token is required")
        if from_date.tzinfo is None or to_date.tzinfo is None:
            raise ValueError("from_date and to_date must be timezone-aware")
        start = from_date.astimezone(IST)
        end = to_date.astimezone(IST)
        if end <= start:
            raise ValueError("to_date must be later than from_date")
        if (end.date() - start.date()).days > INTERVAL_MAX_DAYS[interval]:
            raise ValueError(
                f"{interval} requests are limited to {INTERVAL_MAX_DAYS[interval]} days"
            )

        now = time.monotonic()
        if self._last_request_at is not None:
            delay = self._minimum_interval - (now - self._last_request_at)
            if delay > 0:
                time.sleep(delay)
        self._last_request_at = time.monotonic()

        headers = {
            "Authorization": f"Bearer {self.session.jwt_token}",
            "X-PrivateKey": self.session.api_key,
            "Accept": "application/json",
            "Content-Type": "application/json",
            "X-UserType": "USER",
            "X-SourceID": "WEB",
            "X-ClientLocalIP": self.session.client_local_ip,
            "X-ClientPublicIP": self.session.client_public_ip,
            "X-MACAddress": self.session.mac_address,
        }
        payload = {
            "exchange": exchange,
            "symboltoken": symbol_token,
            "interval": interval,
            "fromdate": start.strftime("%Y-%m-%d %H:%M"),
            "todate": end.strftime("%Y-%m-%d %H:%M"),
        }
        response = self._client.post(HISTORICAL_CANDLE_URL, headers=headers, json=payload)
        response.raise_for_status()
        body = response.json()
        if not isinstance(body, dict) or body.get("status") is not True:
            message = body.get("message", "Unknown SmartAPI error") if isinstance(body, dict) else "Invalid response"
            raise RuntimeError(f"Angel One historical API rejected the request: {message}")
        rows = body.get("data")
        if not isinstance(rows, list):
            raise RuntimeError("Angel One historical API response did not contain candle rows")
        return normalize_historical_candles(rows)
