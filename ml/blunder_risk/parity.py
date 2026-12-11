"""Writes a fixture of PGNs and their Python features, which the TypeScript tests compare against.

  python -m blunder_risk.parity ../src/test/riskParity.json
"""

from __future__ import annotations

import json
import random
import sys

import chess

from .features import FEATURE_NAMES, extract

SCHOLARS_MATE = """[Event "Live Chess"]
[TimeControl "180+2"]

1. e4 {[%clk 0:03:01.9]} 1... e5 {[%clk 0:03:00.1]} 2. Qh5 {[%clk 0:02:59]} 2... Nc6 {[%clk 0:02:52]}
3. Bc4 {[%clk 0:02:58]} 3... Nf6 {[%clk 0:02:30]} 4. Qxf7# {[%clk 0:02:59]} 1-0"""


def random_game(seed: int, plies: int, base: float, increment: float) -> str:
    """A legal game with clock comments, preferring captures so it reaches an endgame."""
    rng = random.Random(seed)
    board = chess.Board()
    clocks = [base, base]
    parts = []
    for i in range(plies):
        moves = list(board.legal_moves)
        if not moves:
            break
        captures = [m for m in moves if board.is_capture(m)]
        move = rng.choice(captures if captures and rng.random() < 0.6 else moves)
        side = i % 2
        clocks[side] = max(0.5, clocks[side] - rng.uniform(0.5, 9) + increment)
        san = board.san(move)
        board.push(move)
        s = clocks[side]
        clk = f"{int(s // 3600)}:{int(s % 3600 // 60):02d}:{s % 60:04.1f}"
        parts.append((f"{i // 2 + 1}. " if side == 0 else f"{i // 2 + 1}... ") + f"{san} {{[%clk {clk}]}}")
    tc = f"{int(base)}+{int(increment)}" if increment else f"{int(base)}"
    return f'[TimeControl "{tc}"]\n\n' + " ".join(parts) + " *", tc


def build() -> dict:
    cases = [{"pgn": SCHOLARS_MATE, "time_control": "180+2", "white": 1500, "black": 1300}]
    for seed, (base, inc) in enumerate([(180, 0), (300, 2), (60, 0)]):
        pgn, tc = random_game(seed, 90, base, inc)
        cases.append({"pgn": pgn, "time_control": tc, "white": 1200 + 100 * seed, "black": 1650 - 150 * seed})
    for c in cases:
        c["features"] = [[round(v, 9) for v in p.features] for p in extract(c["pgn"], c["time_control"], c["white"], c["black"])]
    return {"feature_names": FEATURE_NAMES, "cases": cases}


if __name__ == "__main__":
    with open(sys.argv[1], "w") as f:
        json.dump(build(), f, indent=0)
