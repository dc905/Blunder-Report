"""Labels: was a move a blunder? Same definition as the site's engine review (src/lib/analysis.ts):
a move that drops the mover's winning chances by 0.3 or more (on Lichess's -1..+1 scale)."""

from __future__ import annotations

import math
from typing import Protocol

import chess

BLUNDER_DROP = 0.3


class Engine(Protocol):
    def score(self, board: chess.Board) -> tuple[str, int]:
        """('cp', centipawns) or ('mate', n) from the side to move's point of view."""


def win_chances(kind: str, value: int) -> float:
    """Same curve as winChances in src/lib/analysis.ts."""
    if kind == "mate":
        if value == 0:
            return -1.0  # side to move is checkmated
        return 1.0 if value > 0 else -1.0
    cp = max(-1000, min(1000, value))
    return 2 / (1 + math.exp(-0.00368208 * cp)) - 1


def position_chances(board: chess.Board, engine: Engine) -> float:
    """Winning chances for the side to move; game-over positions don't need the engine."""
    if board.is_checkmate():
        return -1.0
    if board.is_stalemate() or board.is_insufficient_material() or board.can_claim_draw():
        return 0.0
    return win_chances(*engine.score(board))


def label_moves(fens: list[str], engine: Engine) -> list[tuple[float, int]]:
    """For a game's positions [start, after move 1, ..., after move n], returns
    (drop in winning chances, is_blunder) for each move. Each position is scored once."""
    chances = [position_chances(chess.Board(fen), engine) for fen in fens]
    out = []
    for i in range(len(fens) - 1):
        # Before the move it's the mover's turn; after it, the opponent's, so flip the sign.
        drop = max(0.0, chances[i] + chances[i + 1])
        out.append((drop, int(drop >= BLUNDER_DROP)))
    return out


class Stockfish:
    """Stockfish through python-chess, with a fixed node budget per position (fast, deterministic)."""

    def __init__(self, path: str = "stockfish", nodes: int = 20_000, threads: int = 1):
        import chess.engine

        self._limit = chess.engine.Limit(nodes=nodes)
        self._engine = chess.engine.SimpleEngine.popen_uci(path)
        self._engine.configure({"Threads": threads, "Hash": 32})

    def score(self, board: chess.Board) -> tuple[str, int]:
        info = self._engine.analyse(board, self._limit)
        pov = info["score"].pov(board.turn)
        if pov.is_mate():
            return ("mate", pov.mate())
        return ("cp", pov.score())

    def close(self) -> None:
        self._engine.quit()
