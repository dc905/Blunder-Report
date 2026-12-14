import { BLUNDER_TYPE_LABELS } from '../lib/blunderTypes';
import type { Progress } from '../lib/progress';

export function ProgressPanel({ progress }: { progress: Progress | null }) {
  if (!progress) return null;
  const { headline, focus, focusHabit, changes, milestones, baseline } = progress;
  return (
    <section className="panel progress">
      <h2>Your progress</h2>
      <p className="progress-headline">{headline}</p>

      {focus && focusHabit && (
        <div className="focus-card">
          <span className="card-label">This week's focus</span>
          <strong>{BLUNDER_TYPE_LABELS[focus]}</strong>
          <p>{focusHabit}</p>
        </div>
      )}

      {baseline && changes.length > 0 && (
        <>
          <h3>Blunders per game by type</h3>
          <ul className="changes">
            {changes.map((c) => {
              const better = c.after < c.before;
              const same = Math.abs(c.after - c.before) < 0.05;
              return (
                <li key={c.type}>
                  <span>{BLUNDER_TYPE_LABELS[c.type]}</span>
                  <span className="muted">
                    {c.before.toFixed(1)} → <strong>{c.after.toFixed(1)}</strong>
                  </span>
                  <span className={same ? 'muted' : better ? 'good' : 'bad'}>{same ? '=' : better ? '▼' : '▲'}</span>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {milestones.length > 0 && (
        <ul className="milestones">
          {milestones.map((m) => (
            <li key={m}>🏅 {m}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
