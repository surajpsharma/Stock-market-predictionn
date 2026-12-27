from __future__ import annotations

import numpy as np
import pandas as pd

FEATURE_COLUMNS = [
    "return_1", "return_5", "return_10", "ema_10_gap", "ema_20_gap",
    "rsi_14", "atr_14_pct", "volume_ratio_20", "volatility_20",
]


def build_features(candles: pd.DataFrame) -> pd.DataFrame:
    """Build features using current and past candles only."""
    required = {"open", "high", "low", "close", "volume"}
    missing = required.difference(candles.columns)
    if missing:
        raise ValueError(f"Missing OHLCV columns: {', '.join(sorted(missing))}")
    if candles.empty:
        raise ValueError("At least one candle is required")
    data = candles.copy()
    for column in required:
        data[column] = pd.to_numeric(data[column], errors="coerce")
    if data[list(required)].isna().any().any():
        raise ValueError("OHLCV data contains missing or non-numeric values")
    if (data[["open", "high", "low", "close"]] <= 0).any().any():
        raise ValueError("OHLC prices must be positive")
    if (data["volume"] < 0).any():
        raise ValueError("Volume cannot be negative")

    close = data["close"]
    previous_close = close.shift(1)
    delta = close.diff()
    gain = delta.clip(lower=0).rolling(14, min_periods=14).mean()
    loss = (-delta.clip(upper=0)).rolling(14, min_periods=14).mean()
    rs = gain / loss.replace(0, np.nan)
    rsi = 100 - (100 / (1 + rs))
    rsi = rsi.mask((loss == 0) & (gain > 0), 100)
    rsi = rsi.mask((loss == 0) & (gain == 0), 50)

    true_range = pd.concat([
        data["high"] - data["low"],
        (data["high"] - previous_close).abs(),
        (data["low"] - previous_close).abs(),
    ], axis=1).max(axis=1)
    atr = true_range.rolling(14, min_periods=14).mean()

    features = pd.DataFrame(index=data.index)
    features["return_1"] = close.pct_change(1)
    features["return_5"] = close.pct_change(5)
    features["return_10"] = close.pct_change(10)
    features["ema_10_gap"] = close / close.ewm(span=10, adjust=False).mean() - 1
    features["ema_20_gap"] = close / close.ewm(span=20, adjust=False).mean() - 1
    features["rsi_14"] = rsi / 100
    features["atr_14_pct"] = atr / close
    avg_volume = data["volume"].rolling(20, min_periods=20).mean()
    features["volume_ratio_20"] = data["volume"] / avg_volume.replace(0, np.nan)
    features["volatility_20"] = features["return_1"].rolling(20, min_periods=20).std()
    return features.replace([np.inf, -np.inf], np.nan)
