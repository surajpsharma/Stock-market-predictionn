"""Deterministic, candle-only strategy setup detection for Indian cash equities.

This module never fetches prices or places orders. Callers must pass completed,
chronologically ordered candles from an authenticated data source.
"""
from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from math import isfinite
from itertools import pairwise
from typing import Literal


@dataclass(frozen=True)
class Candle:
    timestamp: datetime
    open: float
    high: float
    low: float
    close: float
    volume: int

    def validate(self) -> None:
        values = (self.open, self.high, self.low, self.close)
        if any(not isfinite(value) or value <= 0 for value in values):
            raise ValueError("OHLC prices must be finite and positive")
        if self.high < max(values) or self.low > min(values):
            raise ValueError("Candle high/low do not contain OHLC prices")
        if not isinstance(self.volume, int) or self.volume < 0:
            raise ValueError("Volume must be a non-negative integer")


@dataclass(frozen=True)
class Setup:
    strategy: Literal["opening_range_breakout", "bull_flag", "oversold_reversal"]
    direction: Literal["long"]
    status: Literal["confirmed", "watch"]
    trigger_price: float
    invalidation_price: float
    observed_at: datetime
    rationale: str


def _validated(candles: Iterable[Candle]) -> list[Candle]:
    rows = list(candles)
    for candle in rows:
        candle.validate()
    if any(a.timestamp >= b.timestamp for a, b in pairwise(rows)):
        raise ValueError("Candles must be strictly chronological with no duplicate times")
    return rows


def opening_range_breakout(candles: Iterable[Candle], *, opening_bars: int = 3) -> Setup | None:
    """Detect a long breakout after a 15-minute range (3 x 5-minute bars).

    A wick above the range is insufficient: a later completed candle must close
    above the opening-range high. The input must exclude the still-forming candle.
    """
    rows = _validated(candles)
    if opening_bars < 1 or len(rows) <= opening_bars:
        return None
    opening = rows[:opening_bars]
    opening_high = max(c.high for c in opening)
    opening_low = min(c.low for c in opening)
    # Live scanning evaluates only the latest completed candle. Historical
    # replay should call this function on each progressively growing prefix.
    candle = rows[-1]
    if candle.close > opening_high:
        return Setup(
            strategy="opening_range_breakout", direction="long",
            status="confirmed", trigger_price=candle.close,
            invalidation_price=opening_low, observed_at=candle.timestamp,
            rationale=f"Latest completed candle closed above the first {opening_bars} bars' high; wick-only breaks are ignored.",
        )
    return None


def bull_flag(candles: Iterable[Candle], *, pole_bars: int = 5, flag_min: int = 3, flag_max: int = 8) -> Setup | None:
    """Detect a simple bullish pole, shallow consolidation, and close breakout."""
    rows = _validated(candles)
    if len(rows) < pole_bars + flag_min + 1:
        return None
    for flag_size in range(flag_min, min(flag_max, len(rows) - pole_bars - 1) + 1):
        pole_end = len(rows) - flag_size - 1
        pole = rows[pole_end - pole_bars:pole_end]
        flag = rows[pole_end:len(rows) - 1]
        breakout = rows[-1]
        if len(pole) != pole_bars or len(flag) != flag_size:
            continue
        pole_gain = pole[-1].close / pole[0].open - 1
        pole_high = max(c.high for c in pole)
        pole_low = min(c.low for c in pole)
        flag_high = max(c.high for c in flag)
        flag_low = min(c.low for c in flag)
        pullback = (pole_high - flag_low) / max(pole_high - pole_low, 1e-9)
        if pole_gain >= 0.04 and 0 <= pullback <= 0.5 and breakout.close > flag_high:
            return Setup(
                strategy="bull_flag", direction="long", status="confirmed",
                trigger_price=breakout.close, invalidation_price=flag_low,
                observed_at=breakout.timestamp,
                rationale="Strong prior advance, shallow consolidation, then a completed close above the flag high.",
            )
    return None


def _rsi(closes: list[float], period: int = 14) -> float | None:
    if len(closes) <= period:
        return None
    changes = [b - a for a, b in pairwise(closes)]
    gains = [max(change, 0.0) for change in changes[-period:]]
    losses = [max(-change, 0.0) for change in changes[-period:]]
    avg_gain = sum(gains) / period
    avg_loss = sum(losses) / period
    if avg_loss == 0:
        return 100.0 if avg_gain else 50.0
    relative_strength = avg_gain / avg_loss
    return 100 - (100 / (1 + relative_strength))


def oversold_reversal(candles: Iterable[Candle], *, period: int = 14, threshold: float = 30.0) -> Setup | None:
    """Flag a watch setup when RSI exits oversold; it is not a buy instruction."""
    rows = _validated(candles)
    if period < 2 or len(rows) < period + 2:
        return None
    previous = _rsi([c.close for c in rows[:-1]], period)
    current = _rsi([c.close for c in rows], period)
    if previous is None or current is None or not (previous < threshold <= current):
        return None
    return Setup(
        strategy="oversold_reversal", direction="long", status="watch",
        trigger_price=rows[-1].close, invalidation_price=rows[-1].low,
        observed_at=rows[-1].timestamp,
        rationale=f"RSI({period}) crossed back above {threshold:g} after an oversold reading; confirmation is still required.",
    )


def scan_setups(candles: Iterable[Candle]) -> list[Setup]:
    """Run supported deterministic setups over the same completed candle series."""
    rows = _validated(candles)
    found = [
        opening_range_breakout(rows),
        bull_flag(rows),
        oversold_reversal(rows),
    ]
    return [setup for setup in found if setup is not None]
