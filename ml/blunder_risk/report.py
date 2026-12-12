"""Markdown report of a training run: data, model comparison, what drives risk, calibration."""

from __future__ import annotations

EXPLAIN = {
    "clock_frac": "share of the starting clock left",
    "low_clock": "low on time",
    "low_clock_middlegame": "low on time in the middlegame",
    "spent_frac": "share of the clock spent on the move",
    "phase_opening": "in the opening",
    "phase_endgame": "in the endgame",
    "pieces": "pieces on the board",
    "material_diff": "material advantage",
    "legal_moves": "number of legal moves",
    "captures": "number of possible captures",
    "in_check": "in check",
    "move_number": "move number",
    "rating_diff": "rating advantage",
    "log_base": "longer time control",
}


def _table(cols: list[str], rows: list[tuple]) -> list[str]:
    return ["| " + " | ".join(cols) + " |", "|" + "---|" * len(cols), *("| " + " | ".join(str(v) for v in r) + " |" for r in rows)]


def render_report(model: dict, results: dict, calibration: list, ratios: list, analysis: dict) -> str:
    t = model["trained_on"]
    lines = [
        "# Blunder-risk model",
        "",
        f"Trained on **{t['moves']:,} moves** from **{t['games']:,} rated {t['time_class']} games** "
        f"({t['blunders']:,} blunders, {100 * t['blunders'] / t['moves']:.2f}% of moves), {t['date']}.",
        "",
        "## Model comparison (5-fold cross-validation grouped by game)",
        "",
        *_table(
            ["Model", "ROC AUC", "Avg precision", "Brier", "Log loss"],
            [(n, f"{s.roc_auc:.3f}", f"{s.average_precision:.3f}", f"{s.brier:.4f}", f"{s.log_loss:.4f}") for n, s in results.items()],
        ),
        "",
        "Logistic regression ships to the browser: its prediction is a dot product, and each coefficient has a plain meaning.",
        "",
        "## What drives blunder risk",
        "",
        "Odds of a blunder when the feature rises by one standard deviation (logistic regression, all features together):",
        "",
        *_table(["Feature", "Odds ratio"], [(f"{EXPLAIN.get(n, n)} (`{n}`)", f"×{r:.2f}") for n, r in ratios]),
        "",
        "## Calibration (out-of-fold, by decile of predicted risk)",
        "",
        *_table(["Predicted", "Observed", "Moves"], [(f"{100 * p:.2f}%", f"{100 * o:.2f}%", f"{n:,}") for p, o, n in calibration]),
        "",
        "## The data in SQL",
        "",
    ]
    for title, (cols, rows) in analysis.items():
        lines += [f"**{title}**", "", *_table(cols, rows), ""]
    return "\n".join(lines) + "\n"
