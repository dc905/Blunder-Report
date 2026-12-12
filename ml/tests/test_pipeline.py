import io
import json
import urllib.error

import numpy as np

from blunder_risk import db as dbmod
from blunder_risk.collect import Client, sample_games, source_id, usable
from blunder_risk.features import FEATURE_NAMES
from blunder_risk.pipeline import main
from blunder_risk.report import render_report
from blunder_risk.train import Scores

PGN = '[TimeControl "180"]\n\n1. e4 {[%clk 0:02:59]} 1... e5 {[%clk 0:02:58]} *'


def game(url, **kw):
    g = {"url": url, "rules": "chess", "rated": True, "time_class": "blitz", "time_control": "180", "pgn": PGN, "end_time": 1,
         "white": {"username": "a", "rating": 1500, "result": "win"}, "black": {"username": "b", "rating": 1400, "result": "resigned"}}
    g.update(kw)
    return g


class FakeAPI:
    """Serves canned JSON by URL and records requests."""

    def __init__(self, routes):
        self.routes, self.requests = routes, []

    def __call__(self, req, timeout=None):
        self.requests.append(req)
        url = req.full_url
        if url not in self.routes:
            raise urllib.error.HTTPError(url, 404, "Not Found", {}, None)
        body = self.routes[url]
        if isinstance(body, int):
            raise urllib.error.HTTPError(url, body, "err", {}, None)
        return io.BytesIO(json.dumps(body).encode())


API = "https://api.chess.com/pub"


def test_usable_filters_unrated_variants_and_aborted_games():
    assert usable(game("g"), "blitz")
    assert not usable(game("g", rated=False), "blitz")
    assert not usable(game("g", rules="chess960"), "blitz")
    assert not usable(game("g", time_class="bullet"), "blitz")
    assert not usable(game("g", pgn="1. e4 e5 *"), "blitz")
    assert not usable(game("g", white={"rating": 1, "result": "aborted"}), "blitz")


def test_sample_games_skips_inactive_players_and_caps_per_player():
    routes = {
        f"{API}/country/CA/players": {"players": ["active", "inactive", "bulletonly"]},
        f"{API}/player/active/games/archives": {"archives": [f"{API}/player/active/games/2026/11"]},
        f"{API}/player/active/games/2026/11": {"games": [game(f"g{i}") for i in range(10)]},
        f"{API}/player/inactive/games/archives": {"archives": []},
        f"{API}/player/bulletonly/games/archives": {"archives": [f"{API}/player/bulletonly/games/2026/11"]},
        f"{API}/player/bulletonly/games/2026/11": {"games": [game("b1", time_class="bullet")]},
    }
    api = FakeAPI(routes)
    out = list(sample_games(Client(pause=0, opener=api), ["CA"], players=5, games_per_player=3, log=lambda *a, **k: None))
    assert len(out) == 3 and all(g["url"].startswith("g") for g in out)
    assert all("BlunderReport-ML" in r.get_header("User-agent") for r in api.requests)


def test_sample_games_continues_with_opponents():
    def g(url, white, black):
        return game(url, white={"username": white, "rating": 1500, "result": "win"}, black={"username": black, "rating": 1400, "result": "resigned"})

    routes = {
        f"{API}/country/CA/players": {"players": ["seed"]},
        f"{API}/player/seed/games/archives": {"archives": [f"{API}/player/seed/games/2026/11"]},
        f"{API}/player/seed/games/2026/11": {"games": [g("s1", "seed", "Opp1")]},
        f"{API}/player/Opp1/games/archives": {"archives": [f"{API}/player/Opp1/games/2026/11"]},
        f"{API}/player/Opp1/games/2026/11": {"games": [g("o1", "Opp1", "opp2")]},
        f"{API}/player/opp2/games/archives": {"archives": [f"{API}/player/opp2/games/2026/11"]},
        f"{API}/player/opp2/games/2026/11": {"games": [g("o2", "opp2", "Seed")]},  # "Seed" was already seen
    }
    out = list(sample_games(Client(pause=0, opener=FakeAPI(routes)), ["CA"], players=10, games_per_player=5, seeds_from_lists=1, log=lambda *a, **k: None))
    assert [x["url"] for x in out] == ["s1", "o1", "o2"]


def test_client_returns_none_for_missing_players():
    assert Client(pause=0, opener=FakeAPI({})).get(f"{API}/player/nobody/games/archives") is None


def test_source_id_is_stable_and_anonymous():
    a = source_id("https://www.chess.com/game/live/123")
    assert a == source_id("https://www.chess.com/game/live/123") and len(a) == 16 and "chess.com" not in a


def test_train_command_writes_model_and_report(tmp_path):
    """End to end on synthetic moves: SQLite → cross-validation → model.json + report.md."""
    db = dbmod.connect(str(tmp_path / "d.db"))
    rng = np.random.default_rng(0)
    low = FEATURE_NAMES.index("low_clock")
    for gi in range(60):
        moves = []
        for ply in range(30):
            f = rng.normal(size=len(FEATURE_NAMES)).tolist()
            f[low] = float(rng.random() < 0.2)
            f[FEATURE_NAMES.index("move_number")] = ply // 2 + 1
            blunder = int(rng.random() < (0.25 if f[low] else 0.03))
            moves.append((ply, ply % 2, 1500, *f, 0.5 * blunder, blunder))
        dbmod.insert_game(db, dict(source_id=f"s{gi}", time_class="blitz", base=180, increment=0, white_elo=1500, black_elo=1500, end_time=1), moves)
    out = tmp_path / "out"
    main(["train", "--db", str(tmp_path / "d.db"), "--out", str(out), "--folds", "3"])
    model = json.loads((out / "model.json").read_text())
    assert model["trained_on"]["games"] == 60 and model["trained_on"]["moves"] == 1800
    assert set(model["cv"]) == {"Baseline (average rate)", "Logistic regression", "Gradient boosting"}
    report = (out / "report.md").read_text()
    assert "Model comparison" in report and "low on time" in report and "Blunder rate by clock and phase" in report


def test_report_renders_tables():
    model = {"trained_on": {"moves": 1000, "games": 20, "blunders": 30, "time_class": "blitz", "date": "2026-12-11"}}
    text = render_report(model, {"LR": Scores(0.7, 0.1, 0.03, 0.12)}, [(0.01, 0.012, 100)], [("low_clock", 1.8)], {"Q": (["a"], [(1,)])})
    assert "| LR | 0.700 |" in text and "×1.80" in text and "3.00% of moves" in text


def test_collect_end_to_end_with_real_stockfish(tmp_path, monkeypatch):
    """Collect → features → Stockfish labels in worker processes → SQLite, and the process pool shuts down.
    Needs a Stockfish binary: STOCKFISH_PATH, or `stockfish` on PATH (CI installs it)."""
    import os
    import shutil

    import pytest

    from blunder_risk import pipeline
    from blunder_risk.parity import build

    path = os.environ.get("STOCKFISH_PATH") or shutil.which("stockfish") or shutil.which("/usr/games/stockfish")
    if not path:
        pytest.skip("no Stockfish binary")
    cases = build()["cases"]
    games = [
        game(f"https://www.chess.com/game/live/{i}", pgn=c["pgn"], time_control=c["time_control"],
             white={"username": "w", "rating": c["white"], "result": "win"}, black={"username": "b", "rating": c["black"], "result": "resigned"})
        for i, c in enumerate(cases)
    ]
    # The same game twice, as when two sampled players played each other.
    monkeypatch.setattr(pipeline, "sample_games", lambda *a, **k: iter(games + games[1:2]))
    db_path = str(tmp_path / "e2e.db")
    pipeline.main(["collect", "--db", db_path, "--stockfish", path, "--nodes", "2000", "--workers", "2"])
    db = dbmod.connect(db_path)
    n_games, n_moves = db.execute("SELECT COUNT(*), (SELECT COUNT(*) FROM moves) FROM games").fetchone()
    assert n_games == 3  # the 7-move game is too short to keep
    assert n_moves == sum(len(c["features"]) for c in cases if len(c["features"]) >= 10)
    # Random-ish games are full of blunders; the scholar's mate case isn't stored.
    assert db.execute("SELECT SUM(blunder) FROM moves").fetchone()[0] > 10
