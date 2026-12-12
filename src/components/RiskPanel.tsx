import { useEffect, useMemo, useState } from 'react';
import { riskDrivers, scorePlayerMovesAsync, situations, type RiskModel, type ScoredMove } from '../lib/riskModel';
import type { Game } from '../lib/types';

const pct = (x: number, digits = 0) => `${(x * 100).toFixed(digits)}%`;
const PHASE: { [p: string]: string } = { opening: 'Opening', middlegame: 'Middlegame', endgame: 'Endgame' };

/**
 * When are you most likely to blunder? Runs the trained model on your own moves.
 * No engine needed: it uses the clock, the position and the game situation.
 */
/** Replaying games is the slow part; the most recent 60 (thousands of moves) are plenty for the summary. */
export const MAX_GAMES = 60;

export function RiskPanel({ model, games }: { model: RiskModel; games: Game[] }) {
  const [moves, setMoves] = useState<ScoredMove[] | null>(null);
  // Score a few games at a time after the page has rendered, so it never freezes.
  useEffect(() => {
    const signal = { cancelled: false };
    setMoves(null);
    scorePlayerMovesAsync(model, games.slice(-MAX_GAMES), signal).then((m) => !signal.cancelled && setMoves(m));
    return () => {
      signal.cancelled = true;
    };
  }, [model, games]);
  const list = useMemo(() => (moves ? situations(moves) : []), [moves]);
  const drivers = useMemo(() => riskDrivers(model, 4), [model]);
  if (!moves || moves.length < 50 || list.length === 0) return null;

  const worst = list[0];
  const max = Math.max(...list.map((s) => s.relative));
  const t = model.trained_on;
  const auc = model.cv?.['Logistic regression']?.roc_auc;

  return (
    <section className="panel">
      <h2>When you're most likely to blunder</h2>
      <p className="hint">
        A model trained on {t ? `${t.moves.toLocaleString()} moves from ${t.games.toLocaleString()} real ${t.time_class} games` : 'real games'} scores
        every move you played{games.length > MAX_GAMES ? ` in your last ${MAX_GAMES} games` : ''} by how blunder-prone the situation was.
      </p>
      <p className="risk-headline">
        <strong>
          {PHASE[worst.phase]}
          {worst.lowClock ? ' when low on time' : ''}
        </strong>{' '}
        is your riskiest situation: {worst.relative.toFixed(1)}× your usual blunder risk, and {pct(worst.share)} of your moves are played there.
      </p>

      {list.map((s) => (
        <div className="bar-row" key={`${s.phase}-${s.lowClock}`}>
          <span className="bar-label">
            {PHASE[s.phase]}
            {s.lowClock ? ', low on time' : ''}
          </span>
          <div className="bar-track">
            <div className={`bar-fill ${s.relative > 1.15 ? 'bad' : s.relative < 0.85 ? 'good' : ''}`} style={{ width: `${(s.relative / max) * 100}%` }} />
          </div>
          <span className="bar-value">{s.relative.toFixed(1)}×</span>
          <span className="bar-count">{s.moves} moves</span>
        </div>
      ))}

      <h3>What raises blunder risk, for everyone</h3>
      <ul className="drivers">
        {drivers.map((d) => (
          <li key={d.feature}>
            <span>{d.label[0].toUpperCase() + d.label.slice(1)}</span>
            <strong>×{d.factor.toFixed(2)}</strong>
          </li>
        ))}
      </ul>
      <p className="fineprint">
        Logistic regression on clock, time spent, game phase, material, number of legal moves and rating gap. Odds change per standard deviation,
        with everything else held equal.{auc ? ` Cross-validated ROC AUC: ${auc.toFixed(2)}.` : ''}
      </p>
    </section>
  );
}
