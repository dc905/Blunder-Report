import { useEffect, useMemo, useState } from 'react';
import { insights, lossBreakdown, openingStats, record, tiltReport } from '../lib/stats';
import type { Color, Game } from '../lib/types';
import { WinRateBar } from './Bar';
import { EngineReview } from './EngineReview';
import { PuzzleTrainer } from './PuzzleTrainer';
import type { BlunderSummary, GameReview } from '../lib/analysis';
import { buildSummaryInput, periodLabel } from '../lib/summaryInput';
import { AiSummary } from './AiSummary';
import { ShareButton } from './ShareButton';
import { RiskPanel } from './RiskPanel';
import riskModel from '../lib/riskModel.json';
import type { RiskModel } from '../lib/riskModel';
import type { Puzzle } from '../lib/puzzles';
import { addSnapshot, loadHistory, progressFor, saveHistory, snapshotOf, type ReviewSnapshot } from '../lib/progress';
import { ProgressPanel } from './ProgressPanel';

const pct = (x: number) => `${Math.round(x * 100)}%`;
const REASON_LABELS: { [reason: string]: string } = {
  resigned: 'Resigned',
  checkmated: 'Checkmated',
  timeout: 'Lost on time',
  abandoned: 'Abandoned',
};

interface Props {
  username: string;
  games: Game[];
  timeClass: string;
  puzzles: Puzzle[];
  onReviewed: (reviews: GameReview[]) => void;
  onAnswer: (puzzle: Puzzle, correct: boolean) => void;
}

export function Report({ username, games, timeClass, puzzles, onReviewed, onAnswer }: Props) {
  const [color, setColor] = useState<Color>('white');
  const [engineSummary, setEngineSummary] = useState<BlunderSummary | null>(null);
  const [history, setHistory] = useState<ReviewSnapshot[]>(() => loadHistory(username));
  useEffect(() => setHistory(loadHistory(username)), [username]);
  const progress = useMemo(() => progressFor(history, timeClass, puzzles), [history, timeClass, puzzles]);
  // A review only describes the games it ran on: forget it when the selection changes.
  useEffect(() => setEngineSummary(null), [timeClass, games.length]);
  const summaryInput = useMemo(() => buildSummaryInput(games, timeClass, engineSummary), [games, timeClass, engineSummary]);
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
        <Card label="Period" value={periodLabel(games)} />
        {timeClass !== 'all' && <Card label={`Latest ${timeClass} rating`} value={rating} />}
      </section>
      <ShareButton key={`${timeClass}-${games.length}-${engineSummary ? 'engine' : 'basic'}`} username={username} input={summaryInput} />

      <section className="panel insights">
        <h2>What stands out</h2>
        <ul>
          {insights(games).map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      </section>

      <AiSummary
        key={`${timeClass}-${games.length}-${engineSummary ? 'engine' : 'basic'}`}
        input={summaryInput}
        hasEngineReview={engineSummary !== null}
      />
      <EngineReview
        key={`${timeClass}-${games.length}`}
        games={games}
        onReviewed={(reviews, summary) => {
          setEngineSummary(summary);
          onReviewed(reviews);
          const lastEnd = reviews.reduce<number | null>((m, r) => (r.endTime && (!m || r.endTime > m) ? r.endTime : m), null);
          const next = addSnapshot(history, snapshotOf(summary, timeClass, lastEnd, Date.now()));
          setHistory(next);
          saveHistory(username, next);
        }}
      />
      <ProgressPanel progress={progress} />
      <PuzzleTrainer puzzles={puzzles} onAnswer={onAnswer} suggestedFocus={progress?.focus ?? null} />
      <RiskPanel model={riskModel as RiskModel} games={games} />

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

function Card({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="card">
      <span className="card-label">{label}</span>
      <span className="card-value">{value}</span>
    </div>
  );
}
