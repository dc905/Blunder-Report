import { Chess } from 'chess.js';
import { useEffect, useRef, useState } from 'react';
import {
  blunderInsights,
  countMovesByPhase,
  reviewGame,
  summarize,
  type BlunderSummary,
  type GameReview,
  type MoveReview,
  type Phase,
} from '../lib/analysis';
import { BLUNDER_TYPE_LABELS, type BlunderType } from '../lib/blunderTypes';
import { STOCKFISH_URL, StockfishEvaluator } from '../lib/engine';
import type { Game } from '../lib/types';

type State =
  | { kind: 'idle' }
  | { kind: 'running'; game: number; total: number; positions: number; positionsTotal: number }
  | { kind: 'done'; summary: BlunderSummary }
  | { kind: 'error'; message: string };

const SIZES = [10, 25, 50];
const PHASES: Phase[] = ['opening', 'middlegame', 'endgame'];

/** "e2e4" in a position -> "e4" */
function uciToSan(fen: string, uci: string | null): string | null {
  if (!uci) return null;
  try {
    return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch {
    return null;
  }
}

const formatClock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

interface Props {
  games: Game[];
  onReviewed?: (reviews: GameReview[], summary: BlunderSummary) => void;
}

export function EngineReview({ games, onReviewed }: Props) {
  const [size, setSize] = useState(25);
  const [state, setState] = useState<State>({ kind: 'idle' });
  const cancelled = useRef(false);
  const engine = useRef<StockfishEvaluator | null>(null);

  // Stop the engine if the user leaves or changes filters mid-review.
  useEffect(() => () => {
    cancelled.current = true;
    engine.current?.dispose();
  }, []);

  const reviewable = games.filter((g) => g.pgn);
  const sample = reviewable.slice(-size); // most recent games

  async function run() {
    cancelled.current = false;
    let evaluator: StockfishEvaluator;
    try {
      evaluator = new StockfishEvaluator(STOCKFISH_URL, 10);
    } catch {
      setState({ kind: 'error', message: 'Could not start the chess engine in this browser.' });
      return;
    }
    engine.current = evaluator;
    const reviews: GameReview[] = [];
    try {
      for (let i = 0; i < sample.length; i++) {
        if (cancelled.current) return;
        reviews.push(
          await reviewGame(sample[i], evaluator, (positions, positionsTotal) =>
            setState({ kind: 'running', game: i, total: sample.length, positions, positionsTotal }),
          ),
        );
      }
      const summary = summarize(reviews, countMovesByPhase(sample));
      setState({ kind: 'done', summary });
      onReviewed?.(reviews, summary);
    } catch (err) {
      if (!cancelled.current) setState({ kind: 'error', message: (err as Error).message });
    } finally {
      evaluator.dispose();
      engine.current = null;
    }
  }

  function stop() {
    cancelled.current = true;
    engine.current?.dispose();
    engine.current = null;
    setState({ kind: 'idle' });
  }

  return (
    <section className="panel">
      <h2>Engine review</h2>

      {state.kind === 'idle' || state.kind === 'error' ? (
        <>
          <p className="hint">
            Stockfish checks every move you played and finds your blunders. It runs in your browser, about a few seconds per game.
          </p>
          {reviewable.length === 0 ? (
            <p className="hint">No games with move data in this selection.</p>
          ) : (
            <div className="engine-start">
              <select aria-label="Number of games" value={size} onChange={(e) => setSize(Number(e.target.value))}>
                {SIZES.map((n) => (
                  <option key={n} value={n}>
                    Last {Math.min(n, reviewable.length)} games
                  </option>
                ))}
              </select>
              <button className="primary" onClick={run}>
                Review with Stockfish
              </button>
            </div>
          )}
          {state.kind === 'error' && <p className="error">{state.message}</p>}
        </>
      ) : state.kind === 'running' ? (
        <div className="engine-progress">
          <p>
            Reviewing game {state.game + 1} of {state.total}…
          </p>
          <div className="bar-track">
            <div
              className="bar-fill"
              style={{ width: `${((state.game + state.positions / Math.max(state.positionsTotal, 1)) / state.total) * 100}%` }}
            />
          </div>
          <button className="link" onClick={stop}>
            Stop
          </button>
        </div>
      ) : (
        <Results summary={state.summary} onReset={() => setState({ kind: 'idle' })} />
      )}
    </section>
  );
}

function Results({ summary, onReset }: { summary: BlunderSummary; onReset: () => void }) {
  const maxRate = Math.max(
    ...PHASES.map((p) => (summary.movesByPhase[p] ? summary.blundersByPhase[p] / summary.movesByPhase[p] : 0)),
    0.0001,
  );
  return (
    <div className="engine-results">
      <ul className="insight-list">
        {blunderInsights(summary).map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>

      <div className="cards">
        <Stat label="Games reviewed" value={summary.games} />
        <Stat label="Blunders / game" value={summary.blundersPerGame.toFixed(1)} />
        <Stat label="Mistakes" value={summary.counts.mistake} />
        <Stat label="Inaccuracies" value={summary.counts.inaccuracy} />
      </div>

      <h3>Blunder rate by phase</h3>
      {PHASES.map((p) => {
        const moves = summary.movesByPhase[p];
        const rate = moves ? summary.blundersByPhase[p] / moves : 0;
        return (
          <div className="bar-row" key={p}>
            <span className="bar-label">{p[0].toUpperCase() + p.slice(1)}</span>
            <div className="bar-track">
              <div className="bar-fill bad" style={{ width: `${(rate / maxRate) * 100}%` }} />
            </div>
            <span className="bar-value">{moves ? `${(rate * 100).toFixed(1)}%` : '–'}</span>
            <span className="bar-count">
              {summary.blundersByPhase[p]}/{moves} moves
            </span>
          </div>
        );
      })}

      <BlunderTypes summary={summary} />

      {summary.trend.length >= 2 && (
        <>
          <h3>Blunders per game over time</h3>
          {summary.trend.map((t) => {
            const max = Math.max(...summary.trend.map((x) => x.blundersPerGame), 0.0001);
            return (
              <div className="bar-row" key={t.label}>
                <span className="bar-label">{t.label}</span>
                <div className="bar-track">
                  <div className="bar-fill bad" style={{ width: `${(t.blundersPerGame / max) * 100}%` }} />
                </div>
                <span className="bar-value">{t.blundersPerGame.toFixed(1)}</span>
                <span className="bar-count">{t.games} games</span>
              </div>
            );
          })}
          <p className="muted">Oldest games at the top, most recent at the bottom.</p>
        </>
      )}

      {summary.worst.length > 0 && (
        <>
          <h3>Your costliest moves</h3>
          <ol className="worst">
            {summary.worst.map((m) => (
              <WorstMove key={`${m.gameId}-${m.ply}`} move={m} />
            ))}
          </ol>
        </>
      )}

      <button className="link" onClick={onReset}>
        Review a different set of games
      </button>
    </div>
  );
}

function WorstMove({ move }: { move: MoveReview }) {
  const best = uciToSan(move.fenBefore, move.bestMove);
  const dots = move.ply % 2 === 0 ? '.' : '...';
  return (
    <li>
      <a href={move.gameId} target="_blank" rel="noreferrer">
        {move.moveNumber}
        {dots} {move.san}
      </a>
      <span className={`tag ${move.kind}`}>{move.kind}</span>
      <span className="muted">
        {move.phase}
        {move.clock !== null && `, ${formatClock(move.clock)} left`}
        {move.lowOnTime && ' (low on time)'}
      </span>
      {best && <span className="muted">Best was {best}</span>}
      {move.reason && <span className="reason">{move.reason}</span>}
    </li>
  );
}

function BlunderTypes({ summary }: { summary: BlunderSummary }) {
  const rows = (Object.entries(summary.blundersByType) as [BlunderType, number][])
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1]);
  if (!rows.length) return null;
  const max = rows[0][1];
  return (
    <>
      <h3>What kind of blunders</h3>
      {rows.map(([type, n]) => (
        <div className="bar-row" key={type}>
          <span className="bar-label">{BLUNDER_TYPE_LABELS[type]}</span>
          <div className="bar-track">
            <div className="bar-fill bad" style={{ width: `${(n / max) * 100}%` }} />
          </div>
          <span className="bar-value">{n}</span>
          <span className="bar-count">{Math.round((n / summary.counts.blunder) * 100)}%</span>
        </div>
      ))}
    </>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="card">
      <span className="card-label">{label}</span>
      <span className="card-value">{value}</span>
    </div>
  );
}
