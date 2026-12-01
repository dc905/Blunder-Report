import { useState } from 'react';
import { insights, lossBreakdown, openingStats, record, tiltReport } from '../lib/stats';
import type { Color, Game } from '../lib/types';
import { WinRateBar } from './Bar';
import { EngineReview } from './EngineReview';
import { PuzzleTrainer } from './PuzzleTrainer';
import type { GameReview } from '../lib/analysis';
import type { Puzzle } from '../lib/puzzles';

const pct = (x: number) => `${Math.round(x * 100)}%`;
const REASON_LABELS: { [reason: string]: string } = {
  resigned: 'Resigned',
  checkmated: 'Checkmated',
  timeout: 'Lost on time',
  abandoned: 'Abandoned',
};

interface Props {
  games: Game[];
  timeClass: string;
  puzzles: Puzzle[];
  onReviewed: (reviews: GameReview[]) => void;
  onAnswer: (puzzle: Puzzle, correct: boolean) => void;
}

export function Report({ games, timeClass, puzzles, onReviewed, onAnswer }: Props) {
  const [color, setColor] = useState<Color>('white');
  const overall = record(games);
  const tilt = tiltReport(games);
  const openings = openingStats(games, color, 3).slice(0, 10);
  const losses = lossBreakdown(games);
  const rating = games.length ? games[games.length - 1].myRating : 0;

  return (
    <div className="report">
      <section className="cards">
        <Card label="Games" value={overall.games} />
        <Card label="Win rate" value={pct(overall.winRate)} />
        <Card label="W / L / D" value={`${overall.wins} / ${overall.losses} / ${overall.draws}`} />
        <Card label="Period" value={period(games)} />
        {timeClass !== 'all' && <Card label={`Latest ${timeClass} rating`} value={rating} />}
      </section>

      <section className="panel insights">
        <h2>What stands out</h2>
        <ul>
          {insights(games).map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      </section>

      <EngineReview key={`${timeClass}-${games.length}`} games={games} onReviewed={onReviewed} />
      <PuzzleTrainer puzzles={puzzles} onAnswer={onAnswer} />

      <section className="panel">
        <h2>Tilt check</h2>
        <p className="hint">
          Win rate of the next game in the same session. The line marks your average ({pct(tilt.overall.winRate)}).
        </p>
        <WinRateBar label="After a win" score={tilt.afterWin} baseline={tilt.overall.winRate} />
        <WinRateBar label="After 1 loss" score={tilt.afterLoss} baseline={tilt.overall.winRate} />
        <WinRateBar label="After 2+ losses" score={tilt.afterTwoPlusLosses} baseline={tilt.overall.winRate} />
        <h3>By game number in a session</h3>
        {tilt.bySessionPosition.map((score, i) => (
          <WinRateBar
            key={i}
            label={i === tilt.bySessionPosition.length - 1 ? `Game ${i + 1}+` : `Game ${i + 1}`}
            score={score}
            baseline={tilt.overall.winRate}
          />
        ))}
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Openings</h2>
          <div className="toggle" role="tablist">
            {(['white', 'black'] as const).map((c) => (
              <button key={c} role="tab" aria-selected={color === c} className={color === c ? 'on' : ''} onClick={() => setColor(c)}>
                As {c}
              </button>
            ))}
          </div>
        </div>
        <p className="hint">
          Named after the opening the game reached, whoever chose it: as White you can still face the Sicilian.
        </p>
        {openings.length === 0 ? (
          <p className="hint">Not enough games as {color} (3+ per opening needed).</p>
        ) : (
          openings.map((o) => <WinRateBar key={o.family} label={o.family} score={o} baseline={overall.winRate} />)
        )}
      </section>

      <section className="panel">
        <h2>How you lose</h2>
        {losses.total === 0 ? (
          <p className="hint">No losses in this period. Impressive.</p>
        ) : (
          <ul className="reasons">
            {losses.byReason.map((r) => (
              <li key={r.reason}>
                <span>{REASON_LABELS[r.reason] ?? r.reason}</span>
                <strong>{pct(r.share)}</strong>
                <span className="bar-count">{r.count} games</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

const DATE = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });

/** "Sep 2 – Nov 30" for the games shown, so it's clear what the numbers cover. */
function period(games: Game[]): string {
  if (!games.length) return '–';
  const first = new Date(games[0].endTime * 1000);
  const last = new Date(games[games.length - 1].endTime * 1000);
  return `${DATE.format(first)} – ${DATE.format(last)}`;
}

function Card({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="card">
      <span className="card-label">{label}</span>
      <span className="card-value">{value}</span>
    </div>
  );
}
