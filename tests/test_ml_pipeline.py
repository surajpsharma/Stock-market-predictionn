import numpy as np
import pandas as pd

from bharattrader.ml.dataset import build_training_dataset
from bharattrader.ml.features import FEATURE_COLUMNS, build_features
from bharattrader.ml.training import train_baseline


def sample_candles(rows: int = 420) -> pd.DataFrame:
    rng = np.random.default_rng(17)
    returns = rng.normal(0.0002, 0.012, rows)
    close = 22000 * np.cumprod(1 + returns)
    open_price = close * (1 + rng.normal(0, 0.001, rows))
    return pd.DataFrame({
        "open": open_price,
        "high": np.maximum(open_price, close) * 1.003,
        "low": np.minimum(open_price, close) * 0.997,
        "close": close,
        "volume": rng.integers(1000, 50000, rows),
    })


def test_features_are_point_in_time() -> None:
    candles = sample_candles()
    features = build_features(candles)
    changed = candles.copy()
    changed.loc[300:, "close"] *= 1.4
    changed_features = build_features(changed)
    assert list(features.columns) == FEATURE_COLUMNS
    pd.testing.assert_series_equal(features.loc[250], changed_features.loc[250])


def test_labels_use_three_class_domain() -> None:
    dataset = build_training_dataset(sample_candles())
    assert set(dataset["target"].unique()).issubset({-1, 0, 1})
    assert len(dataset) > 300


def test_baseline_uses_chronological_split() -> None:
    _, result = train_baseline(sample_candles())
    assert result.train_rows > result.test_rows
    assert result.split == "chronological_80_20"
    assert 0 <= result.accuracy <= 1
    assert 0 <= result.balanced_accuracy <= 1
    assert result.live_predictions_enabled is False
