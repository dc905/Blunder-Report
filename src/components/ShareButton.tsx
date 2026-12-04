import { useState } from 'react';
import type { SummaryInput } from '../../worker/src/input';
import { API_URL, createShare, shareUrl } from '../lib/server';

type State = { kind: 'idle' } | { kind: 'saving' } | { kind: 'done'; url: string; copied: boolean } | { kind: 'error'; message: string };

/** Saves a snapshot of the current stats and shows a link to it. Hidden without a server. */
export function ShareButton({ username, input }: { username: string; input: SummaryInput | null }) {
  const [state, setState] = useState<State>({ kind: 'idle' });
  if (!API_URL || !input) return null;

  async function share() {
    setState({ kind: 'saving' });
    try {
      const id = await createShare(username, input!);
      const url = shareUrl(id);
      let copied = false;
      try {
        await navigator.clipboard.writeText(url);
        copied = true;
      } catch {
        // Clipboard can be blocked; the link is shown either way.
      }
      setState({ kind: 'done', url, copied });
    } catch (err) {
      setState({ kind: 'error', message: (err as Error).message || 'Could not create a link.' });
    }
  }

  return (
    <div className="share">
      {state.kind === 'done' ? (
        <p className="share-link">
          {state.copied ? 'Link copied: ' : 'Share this link: '}
          <a href={state.url}>{state.url}</a>
        </p>
      ) : (
        <button className="secondary" onClick={share} disabled={state.kind === 'saving'}>
          {state.kind === 'saving' ? 'Creating link…' : 'Share this report'}
        </button>
      )}
      {state.kind === 'error' && <p className="error">{state.message}</p>}
    </div>
  );
}
