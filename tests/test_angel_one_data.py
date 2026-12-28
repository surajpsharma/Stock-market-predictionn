from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from runpy import run_path

import pytest

from bharattrader.data.angel_one import (
    instrument_to_supabase_row,
    normalize_historical_candles,
    normalize_instrument_master,
    parse_instrument_master,
)


def test_instrument_master_normalizes_supported_contracts_and_counts_skips() -> None:
    result = normalize_instrument_master([
        {
            "token": "99926000", "symbol": "NIFTY", "name": "NIFTY",
            "exch_seg": "NSE", "instrumenttype": "AMXIDX", "lotsize": "1",
            "tick_size": "0.05",
        },
        {
            "token": "12345", "symbol": "NIFTY27JANFUT", "name": "NIFTY",
            "exch_seg": "NFO", "instrumenttype": "FUTIDX", "expiry": "27JAN2027",
            "strike": "0", "lotsize": "65", "tick_size": "0.05",
        },
        {"token": "", "symbol": "BROKEN", "exch_seg": "NSE"},
        {"token": "1", "symbol": "OTHER", "exch_seg": "UNKNOWN"},
    ])
    assert len(result.instruments) == 2
    assert result.instruments[1].expiry == "2027-01-27"
    assert result.instruments[1].lot_size == 65
    assert result.skipped_rows == 1
    assert result.unsupported_exchange_rows == 1


def test_instrument_master_deduplicates_exchange_token() -> None:
    rows = [
        {"token": "1", "symbol": "ABC", "exch_seg": "NSE"},
        {"token": "1", "symbol": "XYZ", "exch_seg": "NSE"},
    ]
    result = normalize_instrument_master(rows)
    assert len(result.instruments) == 1
    assert result.skipped_rows == 1


def test_historical_candles_validate_and_preserve_timezone() -> None:
    candles = normalize_historical_candles([
        ["2026-12-27T09:15:00+05:30", "100", "103", "99", "102", "1200"],
        ["2026-12-27T09:16:00+05:30", "102", "104", "101", "103", "1400"],
    ])
    assert len(candles) == 2
    assert candles[0].volume == 1200
    assert candles[0].timestamp.utcoffset().total_seconds() == 19800


@pytest.mark.parametrize("rows", [
    [["2026-12-27T09:15:00", 100, 103, 99, 102, 100]],
    [["2026-12-27T09:15:00+05:30", 100, 98, 99, 102, 100]],
    [
        ["2026-12-27T09:15:00+05:30", 100, 103, 99, 102, 100],
        ["2026-12-27T09:15:00+05:30", 102, 104, 101, 103, 100],
    ],
    [["2026-12-27T09:15:00+05:30", 100, 103, 99, 102, -1]],
])
def test_historical_candles_reject_bad_rows(rows) -> None:
    with pytest.raises(ValueError):
        normalize_historical_candles(rows)


def test_official_master_exchange_aliases_and_tick_size_units() -> None:
    result = parse_instrument_master(
        b'[{"token":"2885","symbol":"RELIANCE-EQ","name":"RELIANCE",'
        b'"exch_seg":"nse_cm","instrumenttype":"","lotsize":"1",'
        b'"tick_size":"5.000000"}]'
    )
    assert len(result.instruments) == 1
    assert result.instruments[0].exchange == "NSE"
    assert result.instruments[0].tick_size == Decimal("0.05")


@pytest.mark.parametrize("payload", [b"", b"not-json", b"{}", b"[null]"])
def test_instrument_master_parser_rejects_invalid_payload(payload: bytes) -> None:
    with pytest.raises((TypeError, ValueError)):
        parse_instrument_master(payload)


def test_option_contract_maps_to_existing_supabase_instrument_columns() -> None:
    result = normalize_instrument_master([{
        "token": "98765", "symbol": "NIFTY27JAN27000CE", "name": "NIFTY",
        "exch_seg": "nse_fo", "instrumenttype": "OPTIDX", "expiry": "27JAN2027",
        "strike": "2700000", "lotsize": "65", "tick_size": "5",
    }])
    row = instrument_to_supabase_row(
        result.instruments[0], updated_at=datetime(2026, 12, 27, tzinfo=UTC)
    )
    assert row["exchange"] == "NFO"
    assert row["segment"] == "options"
    assert row["strike_price"] == "27000"
    assert row["option_type"] == "CE"
    assert row["lot_size"] == 65
    assert row["symbol_token"] == "98765"
    assert row["tick_size"] == "0.05"
    assert row["source"] == "angel_one"


def test_sync_command_builds_rows_without_network_or_credentials() -> None:
    script = Path(__file__).resolve().parents[1] / "scripts" / "sync_angel_one_instruments.py"
    build_rows = run_path(script)["build_rows"]

    result = normalize_instrument_master([{
        "token": "2885", "symbol": "RELIANCE-EQ", "name": "RELIANCE",
        "exch_seg": "nse_cm", "instrumenttype": "", "lotsize": "1",
        "tick_size": "5",
    }])
    rows = build_rows(
        result.instruments, updated_at=datetime(2026, 12, 27, tzinfo=UTC)
    )
    assert rows[0]["symbol_token"] == "2885"
    assert rows[0]["segment"] == "equity"
    assert rows[0]["source"] == "angel_one"


def test_instrument_master_skips_malformed_expiry_contract() -> None:
    result = normalize_instrument_master([{
        "token": "111", "symbol": "BAD27XYZ2027FUT", "name": "BAD",
        "exch_seg": "nse_fo", "instrumenttype": "FUTIDX",
        "expiry": "27XYZ2027", "lotsize": "65",
    }])
    assert result.instruments == ()
    assert result.skipped_rows == 1
