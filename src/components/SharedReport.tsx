import { useEffect, useState } from 'react';
import type { Rate } from '../../worker/src/input';
import { loadShare, type SharedReport as Shared } from '../lib/server';
import { WinRateBar } from './Bar';

const pct = (x: number) => `${Math.round(x * 100)}%`;
const REASON_LABELS: { [reason: string]: string } = {
  resigned: 'Resigned',
  checkmated: 'Checkmated',
  timeout: 'Lost on time',
  abandoned: 'Abandoned',
};

type State = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; report: Shared };

/** Read-only view of a report someone shared (?report=ID). */
export function SharedReport({ id }: { id: string }) {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;
    loadShare(id)
      .then((report) => !cancelled && setState({ kind: 'ready', report }))
      .catch((err: Error) => !cancelled && setState({ kind: 'error', message: err.message }));
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (state.kind === 'loading') return <p className="hint">Loading the shared report…</p>;
  if (state.kind === 'error') return <p className="error">{state.message}</p>;

  const { username, createdAt, data } = state.report;
  const base = data.overall.winRate;
  const created = new Date(createdAt).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' });
  const tc = data.timeClass === 'all' ? 'all time controls' : data.timeClass;

  return (
    <div className="report">
      <p className="shared-banner">
        <strong>{username}</strong>'s report ({tc}, {data.period}), shared on {created}.
      </p>

      <section className="cards">
        <Card label="Games" value={data.overall.games} />
        <Card label="Win rate" value={pct(base)} />
        <Card label="W / L / D" value={`${data.overall.wins} / ${data.overall.losses} / ${data.overall.draws}`} />
        <Card label="Period" value={data.period} />
      </section>

      <section className="panel">
        <h2>Tilt check</h2>
        <p className="hint">Win rate of the next game in the same session. The line marks the average ({pct(base)}).</p>
        <WinRateBar label="After a win" score={data.tilt.afterWin} baseline={base} />
        <WinRateBar label="After 1 loss" score={data.tilt.afterLoss} baseline={base} />
        <WinRateBar label="After 2+ losses" score={data.tilt.afterTwoPlusLosses} baseline={base} />
      </section>

      {(data.openings.white.length > 0 || data.openings.black.length > 0) && (
        <section className="panel">
          <h2>Openings</h2>
          <OpeningList title="As White" list={data.openings.white} base={base} />
          <OpeningList title="As Black" list={data.openings.black} base={base} />
        </section>
      )}

      {data.engine && (
        <section className="panel">
          <h2>Engine review</h2>
          <p className="hint">Stockfish reviewed the last {data.engine.games} games.</p>
          <div className="cards">
            <Card label="Blunders / game" value={data.engine.blundersPerGame.toFixed(1)} />
            <Card label="Opening blunder rate" value={`${(data.engine.blunderRateByPhase.opening * 100).toFixed(1)}%`} />
            <Card label="Middlegame" value={`${(data.engine.blunderRateByPhase.middlegame * 100).toFixed(1)}%`} />
            <Card label="Endgame" value={`${(data.engine.blunderRateByPhase.endgame * 100).toFixed(1)}%`} />
          </div>
          <p className="hint">{pct(data.engine.blundersLowOnTimeShare)} of blunders happened when low on time.</p>
        </section>
      )}

      {data.losses.length > 0 && (
        <section className="panel">
          <h2>How games are lost</h2>
          <ul className="reasons">
            {data.losses.map((l) => (
              <li key={l.reason}>
                <span>{REASON_LABELS[l.reason] ?? l.reason}</span>
                <strong>{pct(l.share)}</strong>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p>
        <a className="primary-link" href={window.location.pathname}>
          Analyze your own games →
        </a>
      </p>
    </div>
  );
}

function OpeningList({ title, list, base }: { title: string; list: (Rate & { name: string })[]; base: number }) {
  if (list.length === 0) return null;
  return (
    <>
      <h3>{title}</h3>
      {list.map((o) => (
        <WinRateBar key={o.name} label={o.name} score={o} baseline={base} />
      ))}
    </>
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
