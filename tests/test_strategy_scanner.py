from datetime import datetime, timedelta, timezone

import pytest

from bharattrader.strategies.scanner import (
    Candle, bull_flag, opening_range_breakout, oversold_reversal, scan_setups,
)


def series(rows):
    start = datetime(2026, 1, 5, 3, 45, tzinfo=timezone.utc)
    return [
        Candle(start + timedelta(minutes=5 * i), *row)
        for i, row in enumerate(rows)
    ]


def test_orb_requires_completed_close_above_range_not_wick():
    candles = series([
        (100, 102, 99, 101, 1000),
        (101, 103, 100, 102, 1100),
        (102, 104, 101, 103, 1200),
        (103, 105, 102, 103.5, 1500),  # wick above 104, close below
    ])
    assert opening_range_breakout(candles) is None
    candles.append(Candle(candles[-1].timestamp + timedelta(minutes=5), 104, 106, 103, 105, 1800))
    setup = opening_range_breakout(candles)
    assert setup is not None
    assert setup.status == "confirmed"
    assert setup.trigger_price == 105


def test_orb_ignores_insufficient_history():
    assert opening_range_breakout(series([(10, 11, 9, 10, 1)] * 3)) is None


def test_bull_flag_requires_breakout_close():
    candles = series([
        (100, 103, 99, 102, 1000),
        (102, 106, 101, 105, 1100),
        (105, 109, 104, 108, 1200),
        (108, 113, 107, 112, 1300),
        (112, 116, 111, 115, 1400),
        (115, 116, 112, 114, 900),
        (114, 115, 111, 113, 850),
        (113, 114, 111, 112, 800),
        (112, 117, 112, 116.5, 1600),
    ])
    setup = bull_flag(candles)
    assert setup is not None
    assert setup.strategy == "bull_flag"


def test_invalid_candle_order_is_rejected():
    candles = series([(100, 102, 99, 101, 100), (101, 103, 100, 102, 100)])
    with pytest.raises(ValueError, match="chronological"):
        scan_setups(list(reversed(candles)))


def test_invalid_ohlc_is_rejected():
    candle = series([(100, 99, 98, 101, 100)])[0]
    with pytest.raises(ValueError, match="high/low"):
        opening_range_breakout([candle])


def test_orb_does_not_replay_an_old_breakout_as_a_current_signal():
    candles = series([
        (100, 102, 99, 101, 1000),
        (101, 103, 100, 102, 1100),
        (102, 104, 101, 103, 1200),
        (104, 106, 103, 105, 1800),  # earlier completed breakout
        (105, 105.5, 102, 103, 1400),  # latest candle closed back in range
    ])
    assert opening_range_breakout(candles) is None


def test_non_finite_prices_are_rejected():
    candle = series([(100, 102, 99, 101, 100)])[0]
    invalid = Candle(candle.timestamp, float("nan"), 102, 99, 101, 100)
    with pytest.raises(ValueError, match="finite"):
        opening_range_breakout([invalid])


def test_fractional_volume_is_rejected():
    candle = series([(100, 102, 99, 101, 100)])[0]
    invalid = Candle(candle.timestamp, 100, 102, 99, 101, 1.5)
    with pytest.raises(ValueError, match="integer"):
        opening_range_breakout([invalid])
