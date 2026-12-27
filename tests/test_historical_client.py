from datetime import UTC, datetime

import httpx
import pytest

from bharattrader.data.historical import (
    AngelOneHistoricalClient,
    AngelOneSession,
)


def session() -> AngelOneSession:
    return AngelOneSession(
        api_key="test-key",
        jwt_token="test-jwt",
        client_local_ip="192.0.2.10",
        client_public_ip="198.51.100.10",
        mac_address="00:11:22:33:44:55",
    )


def test_historical_client_sends_documented_payload_and_validates_response() -> None:
    requests = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(200, json={
            "status": True,
            "message": "SUCCESS",
            "data": [["2026-12-27T09:15:00+05:30", 100, 103, 99, 102, 1200]],
        })

    client = httpx.Client(transport=httpx.MockTransport(handler))
    with AngelOneHistoricalClient(session(), http_client=client) as api:
        candles = api.fetch_candles(
            exchange="NSE",
            symbol_token="2885",
            interval="ONE_MINUTE",
            from_date=datetime(2026, 12, 27, 9, 15, tzinfo=UTC),
            to_date=datetime(2026, 12, 27, 9, 16, tzinfo=timezone.utc),
        )
    request = requests[0]
    assert request.headers["X-PrivateKey"] == "test-key"
    assert request.headers["Authorization"] == "Bearer test-jwt"
    assert request.read()
    assert len(candles) == 1
    client.close()


def test_historical_client_rejects_unsupported_exchange_and_oversized_range() -> None:
    with AngelOneHistoricalClient(session()) as api:
        with pytest.raises(ValueError, match="not documented"):
            api.fetch_candles(
                exchange="CDS", symbol_token="1", interval="ONE_DAY",
                from_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
                to_date=datetime(2026, 1, 2, tzinfo=timezone.utc),
            )
        with pytest.raises(ValueError, match="limited"):
            api.fetch_candles(
                exchange="NSE", symbol_token="1", interval="ONE_MINUTE",
                from_date=datetime(2026, 1, 1, tzinfo=timezone.utc),
                to_date=datetime(2026, 2, 5, tzinfo=timezone.utc),
            )


def test_historical_client_rejects_naive_datetimes() -> None:
    with AngelOneHistoricalClient(session()) as api:
        with pytest.raises(ValueError, match="timezone-aware"):
            api.fetch_candles(
                exchange="NSE", symbol_token="1", interval="ONE_DAY",
                from_date=datetime(2026, 1, 1),
                to_date=datetime(2026, 1, 2),
            )


def test_historical_client_enforces_conservative_request_pacing() -> None:
    with pytest.raises(ValueError, match="hourly quotas"):
        AngelOneHistoricalClient(session(), minimum_request_interval_seconds=1.0)
