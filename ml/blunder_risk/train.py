"""Train and compare blunder-risk models, then export the one the browser runs.

- Cross-validation is grouped by game: moves from one game never appear in both the
  training and test folds, which would leak information and inflate the scores.
- Three models: a baseline that always predicts the average blunder rate, logistic
  regression, and gradient boosting. Logistic regression ships to the browser because
  its prediction is a dot product and its coefficients are easy to explain.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass

import numpy as np
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss, log_loss, roc_auc_score
from sklearn.model_selection import GroupKFold, cross_val_predict
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from .features import FEATURE_NAMES

MODEL_VERSION = 1


def models() -> dict:
    return {
        "Baseline (average rate)": DummyClassifier(strategy="prior"),
        "Logistic regression": make_pipeline(StandardScaler(), LogisticRegression(C=1.0, max_iter=2000)),
        "Gradient boosting": HistGradientBoostingClassifier(max_iter=300, learning_rate=0.05, max_leaf_nodes=31, random_state=0),
    }


@dataclass
class Scores:
    roc_auc: float
    average_precision: float
    brier: float
    log_loss: float


def score(y: np.ndarray, p: np.ndarray) -> Scores:
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return Scores(
        roc_auc=float(roc_auc_score(y, p)),
        average_precision=float(average_precision_score(y, p)),
        brier=float(brier_score_loss(y, p)),
        log_loss=float(log_loss(y, p)),
    )


def compare(X: np.ndarray, y: np.ndarray, groups: np.ndarray, folds: int = 5) -> tuple[dict[str, Scores], np.ndarray]:
    """Out-of-fold scores for every model, plus logistic regression's out-of-fold predictions."""
    cv = GroupKFold(n_splits=folds)
    results, lr_oof = {}, None
    for name, model in models().items():
        p = cross_val_predict(model, X, y, groups=groups, cv=cv, method="predict_proba")[:, 1]
        results[name] = score(y, p)
        if name == "Logistic regression":
            lr_oof = p
    return results, lr_oof


def calibration_table(y: np.ndarray, p: np.ndarray, bins: int = 10) -> list[tuple[float, float, int]]:
    """(mean predicted, observed rate, moves) per decile of predicted risk."""
    order = np.argsort(p)
    out = []
    for chunk in np.array_split(order, bins):
        if len(chunk):
            out.append((float(p[chunk].mean()), float(y[chunk].mean()), int(len(chunk))))
    return out


def fit_export(X: np.ndarray, y: np.ndarray) -> dict:
    """Fits logistic regression on all data and returns the browser model (plain JSON)."""
    pipe = models()["Logistic regression"].fit(X, y)
    scaler, lr = pipe[0], pipe[1]
    return {
        "version": MODEL_VERSION,
        "features": FEATURE_NAMES,
        "mean": scaler.mean_.tolist(),
        "scale": scaler.scale_.tolist(),
        "coef": lr.coef_[0].tolist(),
        "intercept": float(lr.intercept_[0]),
        "base_rate": float(y.mean()),
    }


def predict(model: dict, x: list[float] | np.ndarray) -> float:
    """Exactly what the browser does (src/lib/riskModel.ts)."""
    z = model["intercept"] + sum(c * (v - m) / s for c, v, m, s in zip(model["coef"], x, model["mean"], model["scale"]))
    return 1 / (1 + math.exp(-z))


def odds_ratios(model: dict) -> list[tuple[str, float]]:
    """How the odds of a blunder change when a feature goes up by one standard deviation."""
    pairs = [(name, math.exp(c)) for name, c in zip(model["features"], model["coef"])]
    return sorted(pairs, key=lambda kv: abs(math.log(kv[1])), reverse=True)


def save(model: dict, path: str) -> None:
    with open(path, "w") as f:
        json.dump(model, f, indent=1)
