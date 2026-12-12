"""Per-move features for the blunder-risk model.

Every feature can be computed from a game's PGN alone (no engine), so the same
numbers can be produced in the browser. src/lib/riskFeatures.ts mirrors this file;
a shared fixture (fixtures/parity.json) checks they agree.
"""

from __future__ import annotations

import io
import math
import re
from dataclasses import dataclass

import chess
import chess.pgn

# Order matters: it's the order of the model's coefficients.
# Seconds left isn't a separate feature: it's almost exactly clock_frac × base, and
# near-duplicate features make the coefficients unstable and impossible to explain.
FEATURE_NAMES = [
    "clock_frac",  # share of the starting clock left before the move (0..1+)
    "low_clock",  # 1 if 10 seconds or less, or under 10% of the starting clock (capped at 30 s)
    "low_clock_middlegame",  # low on time in the middlegame: the riskiest combination in the data
    "spent_frac",  # share of the remaining clock spent on this move
    "phase_opening",  # first 10 moves
    "phase_endgame",  # 6 or fewer queens/rooks/bishops/knights left (after move 10)
    "pieces",  # queens, rooks, bishops and knights on the board
    "material_diff",  # mover's material minus opponent's (P=1, N=B=3, R=5, Q=9), capped at ±15
    "legal_moves",  # how many moves the mover could choose from
    "captures",  # how many of those are captures
    "in_check",  # 1 if the mover is in check
    "move_number",  # full-move number, capped at 80
    "rating_diff",  # mover's rating minus opponent's, in hundreds, capped at ±8
    "log_base",  # log(1 + starting clock in seconds): the time control
]

VALUES = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 0}
CLOCK_RE = re.compile(r"\[%clk\s+([\d:.]+)\]")


def parse_clock(text: str) -> float:
    """'0:04:58.1' -> 298.1 seconds"""
    total = 0.0
    for part in text.split(":"):
        total = total * 60 + float(part)
    return total


def parse_time_control(tc: str) -> tuple[float, float] | None:
    """'300+2' -> (300, 2). Daily games ('1/86400') -> None."""
    if not tc or "/" in tc:
        return None
    base, _, inc = tc.partition("+")
    try:
        b = float(base)
        i = float(inc) if inc else 0.0
    except ValueError:
        return None
    return (b, i) if b > 0 else None


def is_low_clock(clock: float, base: float) -> bool:
    """Same rule as isLowOnTime in src/lib/analysis.ts."""
    return clock <= min(base * 0.1, 30) or clock <= 10


@dataclass
class Ply:
    index: int  # 0-based half-move
    color: chess.Color  # side that moved
    uci: str
    fen_before: str
    fen_after: str
    features: list[float]


def _material(board: chess.Board, color: chess.Color) -> int:
    return sum(VALUES[p.piece_type] for p in board.piece_map().values() if p.color == color)


def position_features(board: chess.Board, move_number: int) -> dict[str, float]:
    """Features of the position the mover is looking at."""
    pieces = sum(1 for p in board.piece_map().values() if p.piece_type in (chess.QUEEN, chess.ROOK, chess.BISHOP, chess.KNIGHT))
    legal = list(board.legal_moves)
    if move_number <= 10:
        phase = "opening"
    elif pieces <= 6:
        phase = "endgame"
    else:
        phase = "middlegame"
    me = board.turn
    diff = _material(board, me) - _material(board, not me)
    return {
        "phase_opening": float(phase == "opening"),
        "phase_endgame": float(phase == "endgame"),
        "pieces": float(pieces),
        "material_diff": float(max(-15, min(15, diff))),
        "legal_moves": float(len(legal)),
        "captures": float(sum(1 for m in legal if board.is_capture(m))),
        "in_check": float(board.is_check()),
        "move_number": float(min(move_number, 80)),
    }


def extract(pgn: str, time_control: str, white_rating: int, black_rating: int) -> list[Ply]:
    """All half-moves of a game with their features. Returns [] for games without usable clocks."""
    tc = parse_time_control(time_control)
    game = chess.pgn.read_game(io.StringIO(pgn))
    if tc is None or game is None:
        return []
    base, increment = tc
    moves = list(game.mainline_moves())
    clocks = [parse_clock(c) for c in CLOCK_RE.findall(pgn)]
    if len(clocks) != len(moves) or not moves:
        return []

    board = game.board()
    last_clock = {chess.WHITE: base, chess.BLACK: base}
    plies: list[Ply] = []
    for i, move in enumerate(moves):
        color = board.turn
        move_number = i // 2 + 1
        before = last_clock[color]
        after = clocks[i]
        # Chess.com adds the increment after the move, so time spent = before - after + increment.
        spent = max(0.0, before - after + increment)
        my_rating = white_rating if color == chess.WHITE else black_rating
        their_rating = black_rating if color == chess.WHITE else white_rating
        f = position_features(board, move_number)
        f.update(
            {
                "clock_frac": before / base,
                "low_clock": float(is_low_clock(before, base)),
                "low_clock_middlegame": float(is_low_clock(before, base) and not f["phase_opening"] and not f["phase_endgame"]),
                "spent_frac": min(1.0, spent / max(before, 1.0)),
                "rating_diff": max(-8.0, min(8.0, (my_rating - their_rating) / 100)),
                "log_base": math.log1p(base),
            }
        )
        fen_before = board.fen()
        board.push(move)
        plies.append(Ply(i, color, move.uci(), fen_before, board.fen(), [f[name] for name in FEATURE_NAMES]))
        last_clock[color] = after
    return plies
