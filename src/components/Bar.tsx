import type { Score } from '../lib/types';

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** One labelled horizontal bar showing a win rate, with a marker for the player's overall average. */
export function WinRateBar({ label, score, baseline }: { label: string; score: Pick<Score, 'games' | 'winRate'>; baseline?: number }) {
  const empty = score.games === 0;
  // Within 2 points of your average counts as normal, not better or worse.
  const diff = baseline === undefined ? 0 : score.winRate - baseline;
  const tone = baseline === undefined || empty || Math.abs(diff) < 0.02 ? '' : diff > 0 ? 'good' : 'bad';
  return (
    <div className="bar-row">
      <span className="bar-label">{label}</span>
      <div className="bar-track">
        {!empty && <div className={`bar-fill ${tone}`} style={{ width: pct(score.winRate) }} />}
        {baseline !== undefined && <div className="bar-baseline" style={{ left: pct(baseline) }} title="Your average" />}
      </div>
      <span className="bar-value">{empty ? '–' : pct(score.winRate)}</span>
      <span className="bar-count">{score.games} games</span>
    </div>
  );
}
