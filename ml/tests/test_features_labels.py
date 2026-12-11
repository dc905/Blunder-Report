import math

import chess
import pytest

from blunder_risk import db as dbmod
from blunder_risk.features import FEATURE_NAMES, extract, is_low_clock, parse_clock, parse_time_control
from blunder_risk.labels import BLUNDER_DROP, label_moves, win_chances

SCHOLARS_MATE = """[Event "Live Chess"]
[TimeControl "180+2"]
[Result "1-0"]

1. e4 {[%clk 0:03:01.9]} 1... e5 {[%clk 0:03:00.1]} 2. Qh5 {[%clk 0:02:59]} 2... Nc6 {[%clk 0:02:52]}
3. Bc4 {[%clk 0:02:58]} 3... Nf6 {[%clk 0:02:30]} 4. Qxf7# {[%clk 0:02:59]} 1-0"""


def feat(ply, name):
    return ply.features[FEATURE_NAMES.index(name)]


def test_parsers():
    assert parse_clock("0:04:58.1") == pytest.approx(298.1)
    assert parse_time_control("300+2") == (300.0, 2.0)
    assert parse_time_control("600") == (600.0, 0.0)
    assert parse_time_control("1/86400") is None
    assert is_low_clock(15, 180) and not is_low_clock(90, 180) and is_low_clock(25, 600) and not is_low_clock(45, 600)


def test_extract_features():
    plies = extract(SCHOLARS_MATE, "180+2", 1500, 1300)
    assert len(plies) == 7
    first, nf6 = plies[0], plies[5]
    # Clock before the first move is the full base; White spent 180 - 181.9 + 2 = 0.1 s.
    assert feat(first, "clock_frac") == 1.0
    assert feat(first, "log_clock") == pytest.approx(math.log1p(180))
    assert feat(first, "spent_frac") == pytest.approx(0.1 / 180)
    assert feat(first, "legal_moves") == 20 and feat(first, "captures") == 0
    assert feat(first, "phase_opening") == 1 and feat(first, "pieces") == 14
    assert feat(first, "rating_diff") == 2.0
    # 3...Nf6: Black had 172 s, spent 172 - 150 + 2 = 24 s; rating diff from Black's side.
    assert nf6.color == chess.BLACK
    assert feat(nf6, "clock_frac") == pytest.approx(172 / 180)
    assert feat(nf6, "spent_frac") == pytest.approx(24 / 172)
    assert feat(nf6, "rating_diff") == -2.0
    assert feat(nf6, "move_number") == 3
    assert plies[1].fen_before == plies[0].fen_after


def test_extract_skips_games_without_clocks_or_daily():
    assert extract("1. e4 e5 *", "180", 1500, 1500) == []
    assert extract(SCHOLARS_MATE, "1/86400", 1500, 1500) == []


def test_win_chances_match_site():
    assert win_chances("cp", 0) == 0
    assert win_chances("cp", 300) == pytest.approx(0.5, abs=0.05)
    assert win_chances("cp", 5000) == win_chances("cp", 1000)
    assert win_chances("mate", 3) == 1 and win_chances("mate", -2) == -1 and win_chances("mate", 0) == -1


class FakeEngine:
    """Scores from a table; unknown positions are level."""

    def __init__(self, table):
        self.table = table
        self.calls = []

    def score(self, board):
        self.calls.append(board.fen())
        return self.table.get(board.fen(), ("cp", 0))


def test_label_moves_flags_the_losing_move():
    plies = extract(SCHOLARS_MATE, "180+2", 1500, 1500)
    fens = [plies[0].fen_before] + [p.fen_after for p in plies]
    # After 3...Nf6, White (to move) has mate in 1.
    engine = FakeEngine({plies[5].fen_after: ("mate", 1)})
    labels = label_moves(fens, engine)
    assert len(labels) == 7
    assert [b for _, b in labels] == [0, 0, 0, 0, 0, 1, 0]
    assert labels[5][0] == pytest.approx(1.0) and labels[5][0] >= BLUNDER_DROP
    # The final checkmate is scored without the engine.
    assert plies[6].fen_after not in engine.calls


def test_sqlite_roundtrip_and_sql_analysis(tmp_path):
    db = dbmod.connect(str(tmp_path / "t.db"))
    plies = extract(SCHOLARS_MATE, "180+2", 1500, 1300)
    labels = [(0.0, 0)] * 5 + [(2.0, 1), (0.0, 0)]
    game = dict(source_id="abc", time_class="blitz", base=180, increment=2, white_elo=1500, black_elo=1300, end_time=1)
    dbmod.insert_game(db, game, [(p.index, int(p.color), 1500 if p.color else 1300, *p.features, d, b) for p, (d, b) in zip(plies, labels)])
    assert dbmod.has_game(db, "abc") and not dbmod.has_game(db, "zzz")
    X, y, groups = dbmod.load_training_data(db)
    assert X.shape == (7, len(FEATURE_NAMES)) and y.sum() == 1 and set(groups) == {1}
    analysis = dbmod.run_analysis(db)
    cols, rows = analysis["Blunder rate by clock and phase"]
    assert cols == ["phase", "clock", "moves", "blunder_pct"]
    assert rows == [("opening", "normal clock", 7, pytest.approx(14.29))]
