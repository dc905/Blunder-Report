"""SQLite storage for the training data. Training reads it back with SQL.

Only what the model needs is stored: anonymous game IDs, ratings, features and labels.
No usernames.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Iterable

from .features import FEATURE_NAMES

SCHEMA = f"""
CREATE TABLE IF NOT EXISTS games (
  id          INTEGER PRIMARY KEY,
  source_id   TEXT    NOT NULL UNIQUE,  -- hash of the game URL, so a game is never stored twice
  time_class  TEXT    NOT NULL,
  base        REAL    NOT NULL,
  increment   REAL    NOT NULL,
  white_elo   INTEGER NOT NULL,
  black_elo   INTEGER NOT NULL,
  end_time    INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS moves (
  game_id   INTEGER NOT NULL REFERENCES games (id),
  ply       INTEGER NOT NULL,
  white     INTEGER NOT NULL,       -- 1 if White made the move
  mover_elo INTEGER NOT NULL,
  {", ".join(f"{name} REAL NOT NULL" for name in FEATURE_NAMES)},
  chance_drop REAL  NOT NULL,       -- lost winning chances (0..2)
  blunder   INTEGER NOT NULL,       -- 1 if drop >= 0.3
  PRIMARY KEY (game_id, ply)
);
CREATE INDEX IF NOT EXISTS idx_moves_blunder ON moves (blunder);
"""


def connect(path: str) -> sqlite3.Connection:
    db = sqlite3.connect(path)
    db.executescript(SCHEMA)
    return db


def has_game(db: sqlite3.Connection, source_id: str) -> bool:
    return db.execute("SELECT 1 FROM games WHERE source_id = ?", (source_id,)).fetchone() is not None


def insert_game(db: sqlite3.Connection, game: dict, moves: Iterable[tuple]) -> int:
    """game: source_id, time_class, base, increment, white_elo, black_elo, end_time.
    moves: (ply, white, mover_elo, *features, drop, blunder)."""
    cur = db.execute(
        "INSERT INTO games (source_id, time_class, base, increment, white_elo, black_elo, end_time) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (game["source_id"], game["time_class"], game["base"], game["increment"], game["white_elo"], game["black_elo"], game["end_time"]),
    )
    game_id = cur.lastrowid
    cols = ["game_id", "ply", "white", "mover_elo", *FEATURE_NAMES, "chance_drop", "blunder"]
    db.executemany(
        f"INSERT INTO moves ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})",
        [(game_id, *m) for m in moves],
    )
    db.commit()
    return game_id


def load_training_data(db: sqlite3.Connection, min_move: int = 1):
    """Feature matrix, labels and game IDs (for grouped cross-validation)."""
    rows = db.execute(
        f"SELECT {', '.join(FEATURE_NAMES)}, blunder, game_id FROM moves WHERE move_number >= ? ORDER BY game_id, ply",
        (min_move,),
    ).fetchall()
    import numpy as np

    data = np.array(rows, dtype=float) if rows else np.zeros((0, len(FEATURE_NAMES) + 2))
    return data[:, : len(FEATURE_NAMES)], data[:, len(FEATURE_NAMES)].astype(int), data[:, -1].astype(int)


# Plain-SQL views of the data, shown in the training report.
ANALYSIS_QUERIES = {
    "Blunder rate by clock and phase": """
        SELECT CASE WHEN phase_opening = 1 THEN 'opening' WHEN phase_endgame = 1 THEN 'endgame' ELSE 'middlegame' END AS phase,
               CASE WHEN low_clock = 1 THEN 'low clock' ELSE 'normal clock' END AS clock,
               COUNT(*) AS moves,
               ROUND(100.0 * AVG(blunder), 2) AS blunder_pct
        FROM moves GROUP BY phase, clock ORDER BY phase, clock""",
    "Blunder rate by rating band": """
        SELECT (mover_elo / 200) * 200 AS rating_band, COUNT(*) AS moves, ROUND(100.0 * AVG(blunder), 2) AS blunder_pct
        FROM moves GROUP BY rating_band HAVING moves >= 200 ORDER BY rating_band""",
    "Blunder rate by number of legal moves": """
        SELECT CASE WHEN legal_moves < 20 THEN '< 20' WHEN legal_moves < 35 THEN '20-34' ELSE '35+' END AS legal_moves_band,
               COUNT(*) AS moves, ROUND(100.0 * AVG(blunder), 2) AS blunder_pct
        FROM moves GROUP BY legal_moves_band ORDER BY MIN(legal_moves)""",
}


def run_analysis(db: sqlite3.Connection) -> dict[str, tuple[list[str], list[tuple]]]:
    out = {}
    for title, sql in ANALYSIS_QUERIES.items():
        cur = db.execute(sql)
        out[title] = ([d[0] for d in cur.description], cur.fetchall())
    return out
