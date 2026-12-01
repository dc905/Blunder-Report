import { useState } from 'react';
import type { SummaryInput } from '../../worker/src/input';

// Set at build time from the SUMMARY_API_URL repository variable. Empty: the panel is hidden.
const SUMMARY_URL = (import.meta.env.VITE_SUMMARY_URL as string | undefined)?.replace(/\/$/, '');

type State = { kind: 'idle' } | { kind: 'loading' } | { kind: 'done'; bullets: string[] } | { kind: 'error'; message: string };

export function AiSummary({ input, hasEngineReview }: { input: SummaryInput | null; hasEngineReview: boolean }) {
  const [state, setState] = useState<State>({ kind: 'idle' });
  if (!SUMMARY_URL || !input) return null;

  async function generate() {
    setState({ kind: 'loading' });
    try {
      const res = await fetch(`${SUMMARY_URL}/summary`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      const data = (await res.json().catch(() => ({}))) as { bullets?: string[]; error?: string };
      if (!res.ok || !data.bullets) throw new Error(data.error ?? 'Something went wrong. Try again.');
      setState({ kind: 'done', bullets: data.bullets });
    } catch (err) {
      setState({ kind: 'error', message: err instanceof TypeError ? 'Could not reach the AI service.' : (err as Error).message });
    }
  }

  return (
    <section className="panel ai">
      <div className="panel-head">
        <h2>Your coach's take</h2>
        {state.kind === 'done' && (
          <button className="link" onClick={generate}>
            Regenerate
          </button>
        )}
      </div>

      {state.kind === 'done' ? (
        <ul className="insight-list">
          {state.bullets.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      ) : (
        <>
          <p className="hint">
            An AI coach reads the numbers on this page and tells you what to work on first.
            {!hasEngineReview && ' Run the engine review first for advice on your blunders too.'}
          </p>
          <button className="primary" onClick={generate} disabled={state.kind === 'loading'}>
            {state.kind === 'loading' ? 'Writing…' : 'Get my summary'}
          </button>
          {state.kind === 'error' && <p className="error">{state.message}</p>}
        </>
      )}
      <p className="fineprint">
        Only these stats are sent to Google's Gemini, not your username or games. On Gemini's free tier, Google may use them to
        improve its products.
      </p>
    </section>
  );
}
