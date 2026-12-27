from __future__ import annotations

import pandas as pd

from bharattrader.ml.features import FEATURE_COLUMNS, build_features


def build_training_dataset(
    candles: pd.DataFrame, horizon: int = 5, neutral_band: float = 0.002
) -> pd.DataFrame:
    """Label forward returns as bearish (-1), sideways (0), or bullish (+1)."""
    if horizon < 1:
        raise ValueError("horizon must be at least one candle")
    if neutral_band < 0:
        raise ValueError("neutral_band cannot be negative")
    features = build_features(candles)
    future_return = candles["close"].shift(-horizon) / candles["close"] - 1
    labels = pd.Series(0, index=candles.index, dtype="int64")
    labels.loc[future_return > neutral_band] = 1
    labels.loc[future_return < -neutral_band] = -1
    dataset = features.copy()
    dataset["target"] = labels
    dataset["future_return_for_evaluation_only"] = future_return
    return dataset.dropna(subset=FEATURE_COLUMNS + ["future_return_for_evaluation_only"])
