"""Command line: collect labelled data, then train and export.

  python -m blunder_risk.pipeline collect --db data.db --players 150 --games-per-player 8
  python -m blunder_risk.pipeline train --db data.db --out out/
"""

from __future__ import annotations

import argparse
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor

from . import db as dbmod
from .collect import Client, sample_games, source_id
from .features import extract, parse_time_control
from .labels import Stockfish, label_moves
from .report import render_report
from .train import calibration_table, compare, fit_export, odds_ratios, save

_engine: Stockfish | None = None


def _init_worker(path: str, nodes: int) -> None:
    global _engine
    _engine = Stockfish(path, nodes=nodes)


def _label(fens: list[str]) -> list[tuple[float, int]]:
    assert _engine is not None
    return label_moves(fens, _engine)


def collect(args: argparse.Namespace) -> None:
    db = dbmod.connect(args.db)
    client = Client(pause=args.pause)
    pending = []
    print("collecting games", flush=True)
    for g in sample_games(client, args.countries.split(","), args.players, args.games_per_player, args.time_class, args.seed):
        sid = source_id(g["url"])
        if dbmod.has_game(db, sid):
            continue
        plies = extract(g["pgn"], g["time_control"], g["white"]["rating"], g["black"]["rating"])
        if len(plies) >= 10:
            pending.append((g, plies))
    print(f"collected {len(pending)} games; labelling with Stockfish ({args.workers} workers, {args.nodes} nodes/position)", flush=True)

    start = time.time()
    with ProcessPoolExecutor(args.workers, initializer=_init_worker, initargs=(args.stockfish, args.nodes)) as pool:
        fens = [[plies[0].fen_before] + [p.fen_after for p in plies] for _, plies in pending]
        for n, ((g, plies), labels) in enumerate(zip(pending, pool.map(_label, fens, chunksize=4)), 1):
            base, inc = parse_time_control(g["time_control"])
            game = dict(
                source_id=source_id(g["url"]), time_class=g["time_class"], base=base, increment=inc,
                white_elo=g["white"]["rating"], black_elo=g["black"]["rating"], end_time=g["end_time"],
            )
            moves = [
                (p.index, int(p.color), g["white"]["rating"] if p.color else g["black"]["rating"], *p.features, drop, blunder)
                for p, (drop, blunder) in zip(plies, labels)
            ]
            dbmod.insert_game(db, game, moves)
            if n % 100 == 0:
                print(f"  {n}/{len(pending)} games labelled ({time.time() - start:.0f}s)", flush=True)
    print(f"done in {time.time() - start:.0f}s", flush=True)


def train(args: argparse.Namespace) -> None:
    db = dbmod.connect(args.db)
    X, y, groups = dbmod.load_training_data(db)
    if len(set(groups)) < args.folds:
        sys.exit(f"not enough games to train ({len(set(groups))})")
    results, oof = compare(X, y, groups, folds=args.folds)
    model = fit_export(X, y)
    model["trained_on"] = {
        "games": int(len(set(groups))),
        "moves": int(len(y)),
        "blunders": int(y.sum()),
        "time_class": args.time_class,
        "date": time.strftime("%Y-%m-%d"),
    }
    model["cv"] = {name: vars(s) for name, s in results.items()}
    os.makedirs(args.out, exist_ok=True)
    save(model, os.path.join(args.out, "model.json"))
    report = render_report(model, results, calibration_table(y, oof), odds_ratios(model), dbmod.run_analysis(db))
    with open(os.path.join(args.out, "report.md"), "w") as f:
        f.write(report)
    print(report)


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(prog="blunder_risk.pipeline")
    sub = p.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("collect")
    c.add_argument("--db", required=True)
    c.add_argument("--countries", default="CA,US,GB,IN,FR,DE")
    c.add_argument("--players", type=int, default=150)
    c.add_argument("--games-per-player", type=int, default=8)
    c.add_argument("--time-class", default="blitz")
    c.add_argument("--seed", type=int, default=0)
    c.add_argument("--pause", type=float, default=0.3)
    c.add_argument("--stockfish", default="stockfish")
    c.add_argument("--nodes", type=int, default=20_000)
    c.add_argument("--workers", type=int, default=os.cpu_count() or 2)
    t = sub.add_parser("train")
    t.add_argument("--db", required=True)
    t.add_argument("--out", default="out")
    t.add_argument("--folds", type=int, default=5)
    t.add_argument("--time-class", default="blitz")
    args = p.parse_args(argv)
    {"collect": collect, "train": train}[args.cmd](args)


if __name__ == "__main__":
    main()
