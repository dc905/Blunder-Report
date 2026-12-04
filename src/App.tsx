import { useEffect, useMemo, useRef, useState } from 'react';
import { Report } from './components/Report';
import { PlayerNotFoundError } from './lib/chesscom';
import { loadGames, wakeServer } from './lib/server';
import { SharedReport } from './components/SharedReport';
import { normalizeGames } from './lib/normalize';
import type { GameReview } from './lib/analysis';
import { loadPuzzles, mergePuzzles, puzzlesFromReviews, savePuzzles, schedule, type Puzzle } from './lib/puzzles';
import type { Game } from './lib/types';

type Status =
  | { kind: 'idle' }
  | { kind: 'loading'; done: number; total: number }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; username: string; games: Game[] };

const TIME_CLASSES = ['all', 'bullet', 'blitz', 'rapid', 'daily'] as const;

// A shared report link: ?report=ID
const SHARED_ID = new URLSearchParams(window.location.search).get('report');

export default function App() {
  const [username, setUsername] = useState('');
  const [months, setMonths] = useState(3);
  const [timeClass, setTimeClass] = useState<(typeof TIME_CLASSES)[number]>('all');
  const [ratedOnly, setRatedOnly] = useState(true); // matches the stats on Chess.com profiles
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [puzzles, setPuzzles] = useState<Puzzle[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  // Start waking the API while the visitor types their username.
  useEffect(() => wakeServer(), []);

  async function analyze(e: React.FormEvent) {
    e.preventDefault();
    const name = username.trim();
    if (!name) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus({ kind: 'loading', done: 0, total: months });
    try {
      const raw = await loadGames(name, months, (done, total) => setStatus({ kind: 'loading', done, total }), controller.signal);
      setStatus({ kind: 'ready', username: name, games: normalizeGames(raw, name) });
      setPuzzles(loadPuzzles(name));
    } catch (err) {
      if (controller.signal.aborted) return;
      const message = err instanceof PlayerNotFoundError ? err.message : 'Could not reach Chess.com. Check your connection and try again.';
      setStatus({ kind: 'error', message });
    }
  }

  // Puzzles are saved in the browser per username, so progress survives a reload.
  function updatePuzzles(update: (current: Puzzle[]) => Puzzle[]) {
    if (status.kind !== 'ready') return;
    const username = status.username;
    setPuzzles((current) => {
      const next = update(current);
      savePuzzles(username, next);
      return next;
    });
  }
  const addReviews = (reviews: GameReview[]) => updatePuzzles((current) => mergePuzzles(current, puzzlesFromReviews(reviews, Date.now())));
  const answerPuzzle = (puzzle: Puzzle, correct: boolean) =>
    updatePuzzles((current) => current.map((p) => (p.id === puzzle.id ? schedule(p, correct, Date.now()) : p)));

  const filtered = useMemo(() => {
    if (status.kind !== 'ready') return [];
    return status.games.filter((g) => (timeClass === 'all' || g.timeClass === timeClass) && (!ratedOnly || g.rated));
  }, [status, timeClass, ratedOnly]);

  return (
    <main>
      <header>
        <h1>Blunder Report</h1>
        <p>Find the patterns behind your losses on Chess.com: tilt, openings and time trouble.</p>
      </header>

      {SHARED_ID ? (
        <SharedReport id={SHARED_ID} />
      ) : (
        <>
          <form className="search" onSubmit={analyze}>
            <input
              aria-label="Chess.com username"
              placeholder="Chess.com username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoFocus
            />
            <select aria-label="Period" value={months} onChange={(e) => setMonths(Number(e.target.value))}>
              <option value={1}>Last month</option>
              <option value={3}>Last 3 months</option>
              <option value={6}>Last 6 months</option>
              <option value={12}>Last 12 months</option>
            </select>
            <button type="submit" disabled={status.kind === 'loading'}>
              {status.kind === 'loading' ? 'Loading…' : 'Analyze'}
            </button>
          </form>

          {status.kind === 'loading' && (
            <p className="hint">
              Fetching month {Math.min(status.done + 1, status.total)} of {status.total}…
            </p>
          )}
          {status.kind === 'error' && <p className="error">{status.message}</p>}

          {status.kind === 'ready' && (
            <>
              <div className="filters" role="tablist" aria-label="Time control">
                {TIME_CLASSES.map((tc) => (
                  <button
                    key={tc}
                    role="tab"
                    aria-selected={timeClass === tc}
                    className={timeClass === tc ? 'on' : ''}
                    onClick={() => setTimeClass(tc)}
                  >
                    {tc}
                  </button>
                ))}
                <label className="rated">
                  <input type="checkbox" checked={ratedOnly} onChange={(e) => setRatedOnly(e.target.checked)} />
                  Rated only
                </label>
              </div>
              {filtered.length === 0 ? (
                <p className="hint">
                  No {ratedOnly ? 'rated ' : ''}
                  {timeClass === 'all' ? '' : timeClass + ' '}games found for {status.username} in this period.
                </p>
              ) : (
                <Report
                  username={status.username}
                  games={filtered}
                  timeClass={timeClass}
                  puzzles={puzzles}
                  onReviewed={addReviews}
                  onAnswer={answerPuzzle}
                />
              )}
            </>
          )}
        </>
      )}

      <footer>Data from the public Chess.com API. Not affiliated with Chess.com.</footer>
    </main>
  );
}
