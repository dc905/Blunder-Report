import numpy as np
import pytest

from blunder_risk.features import FEATURE_NAMES
from blunder_risk.train import calibration_table, compare, fit_export, odds_ratios, predict

LOW = FEATURE_NAMES.index("low_clock")
LEGAL = FEATURE_NAMES.index("legal_moves")
DIFF = FEATURE_NAMES.index("rating_diff")


def synthetic(n_games=300, moves=40, seed=0):
    """Moves where blunders get likelier with a low clock and many legal moves, and less likely for the stronger player."""
    rng = np.random.default_rng(seed)
    X = rng.normal(size=(n_games * moves, len(FEATURE_NAMES)))
    X[:, LOW] = rng.random(len(X)) < 0.15
    X[:, LEGAL] = rng.integers(5, 50, len(X))
    z = -3.2 + 1.6 * X[:, LOW] + 0.04 * (X[:, LEGAL] - 25) - 0.3 * X[:, DIFF]
    y = (rng.random(len(X)) < 1 / (1 + np.exp(-z))).astype(int)
    groups = np.repeat(np.arange(n_games), moves)
    return X, y, groups


def test_models_beat_the_baseline_with_grouped_cv():
    X, y, groups = synthetic()
    results, oof = compare(X, y, groups, folds=4)
    base = results["Baseline (average rate)"]
    lr = results["Logistic regression"]
    assert base.roc_auc == pytest.approx(0.5, abs=0.03)  # its rate varies slightly between folds
    assert lr.roc_auc > 0.7 and lr.brier < base.brier
    assert results["Gradient boosting"].roc_auc > 0.65
    assert oof.shape == y.shape


def test_export_recovers_the_signal_and_predicts_like_sklearn():
    X, y, _ = synthetic(seed=1)
    model = fit_export(X, y)
    assert model["features"] == FEATURE_NAMES and len(model["coef"]) == len(FEATURE_NAMES)
    ratios = dict(odds_ratios(model))
    assert ratios["low_clock"] > 1.5 and ratios["legal_moves"] > 1.2 and ratios["rating_diff"] < 1
    # The plain-Python formula (what the browser runs) matches the fitted scikit-learn pipeline.
    from blunder_risk.train import models

    pipe = models()["Logistic regression"].fit(X, y)
    for row in X[:20]:
        assert predict(model, row) == pytest.approx(pipe.predict_proba(row.reshape(1, -1))[0, 1], rel=1e-6)


def test_calibration_table_bins_by_predicted_risk():
    y = np.array([0, 0, 0, 1, 1] * 20)
    p = np.linspace(0.01, 0.9, 100)
    table = calibration_table(y, p, bins=5)
    assert len(table) == 5 and sum(n for *_, n in table) == 100
    assert table[0][0] < table[-1][0]
