from __future__ import annotations

from dataclasses import asdict, dataclass

import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import accuracy_score, balanced_accuracy_score, classification_report

from bharattrader.ml.dataset import build_training_dataset
from bharattrader.ml.features import FEATURE_COLUMNS


@dataclass
class TrainingResult:
    model_name: str
    train_rows: int
    test_rows: int
    accuracy: float
    balanced_accuracy: float
    majority_class_baseline_accuracy: float
    classification_report: dict
    split: str = "chronological_80_20"
    live_predictions_enabled: bool = False

    def to_dict(self) -> dict:
        return asdict(self)


def train_baseline(candles: pd.DataFrame, horizon: int = 5):
    """Train a baseline with an ordered split and no random shuffling."""
    dataset = build_training_dataset(candles, horizon=horizon)
    if len(dataset) < 120:
        raise ValueError("At least 120 valid labelled rows are required")
    split_index = int(len(dataset) * 0.8)
    train, test = dataset.iloc[:split_index], dataset.iloc[split_index:]
    if train["target"].nunique() < 2:
        raise ValueError("Training period contains fewer than two target classes")
    model = RandomForestClassifier(
        n_estimators=250, max_depth=6, min_samples_leaf=5,
        class_weight="balanced_subsample", random_state=42, n_jobs=-1,
    )
    model.fit(train[FEATURE_COLUMNS], train["target"])
    predictions = model.predict(test[FEATURE_COLUMNS])
    result = TrainingResult(
        model_name="random_forest_baseline",
        train_rows=len(train),
        test_rows=len(test),
        accuracy=float(accuracy_score(test["target"], predictions)),
        balanced_accuracy=float(balanced_accuracy_score(test["target"], predictions)),
        majority_class_baseline_accuracy=float(train["target"].value_counts(normalize=True).max()),
        classification_report=classification_report(
            test["target"], predictions, output_dict=True, zero_division=0
        ),
    )
    return model, result
