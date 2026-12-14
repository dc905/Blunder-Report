import { Chess } from 'chess.js';
import { useEffect, useState } from 'react';
import { BLUNDER_TYPE_LABELS, type BlunderType } from '../lib/blunderTypes';
import { countByType, duePuzzles, type Puzzle } from '../lib/puzzles';
import { Board } from './Board';

type Attempt = { result: 'correct' | 'wrong'; played: string | null } | null; // played = null: gave up

function san(fen: string, uci: string): string {
  try {
    return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch {
    return uci;
  }
}

function timeUntil(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h` : `${Math.round(hours / 24)} days`;
}

interface Props {
  puzzles: Puzzle[];
  onAnswer: (puzzle: Puzzle, correct: boolean) => void;
  suggestedFocus?: BlunderType | null; // the player's most common blunder type
}

export function PuzzleTrainer({ puzzles, onAnswer, suggestedFocus = null }: Props) {
  const [now, setNow] = useState(() => Date.now());
  const [attempt, setAttempt] = useState<Attempt>(null);
  const [current, setCurrent] = useState<Puzzle | null>(null);
  const [focus, setFocus] = useState<BlunderType | null>(null);
  const counts = countByType(puzzles);
  const types = (Object.keys(counts) as BlunderType[]).sort((a, b) => (counts[b] ?? 0) - (counts[a] ?? 0));

  // New puzzles arrive after a review: refresh the clock so they count as due right away.
  useEffect(() => setNow(Date.now()), [puzzles.length]);

  const due = duePuzzles(puzzles, now, focus);
  // Keep showing the same puzzle after answering it, until "Next" is pressed.
  const puzzle = current ?? due[0] ?? null;

  function answer(uci: string | null) {
    if (!puzzle || attempt) return;
    const correct = uci !== null && uci.slice(0, 4) === puzzle.solution.slice(0, 4);
    setCurrent(puzzle);
    setAttempt({ result: correct ? 'correct' : 'wrong', played: uci && san(puzzle.fen, uci) });
    onAnswer(puzzle, correct);
  }

  function next() {
    setAttempt(null);
    setCurrent(null);
    setNow(Date.now());
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Train on your blunders</h2>
        {puzzles.length > 0 && (
          <span className="muted">
            {due.length} due · {puzzles.length} puzzles
          </span>
        )}
      </div>

      {types.length > 0 && (
        <div className="trainer-focus">
          <label>
            Train on{' '}
            <select
              value={focus ?? ''}
              onChange={(e) => {
                setFocus((e.target.value || null) as BlunderType | null);
                setAttempt(null);
                setCurrent(null);
                setNow(Date.now());
              }}
            >
              <option value="">All my blunders</option>
              {types.map((t) => (
                <option key={t} value={t}>
                  {BLUNDER_TYPE_LABELS[t]} ({counts[t]}){t === suggestedFocus ? ' · your #1' : ''}
                </option>
              ))}
            </select>
          </label>
          {suggestedFocus && focus !== suggestedFocus && counts[suggestedFocus] ? (
            <button className="link" onClick={() => { setFocus(suggestedFocus); setAttempt(null); setCurrent(null); setNow(Date.now()); }}>
              Focus on my #1 weakness
            </button>
          ) : null}
        </div>
      )}

      {puzzles.length === 0 ? (
        <p className="hint">Run an engine review and your blunders and mistakes become puzzles here.</p>
      ) : !puzzle && focus ? (
        <p className="hint">No {BLUNDER_TYPE_LABELS[focus].toLowerCase()} puzzles due right now. Pick another type or come back later.</p>
      ) : !puzzle ? (
        <p className="hint">
          All caught up. Next puzzle in {timeUntil(Math.min(...puzzles.map((p) => p.due)) - now)}. Puzzles you solve come back
          less often; ones you miss come back sooner.
        </p>
      ) : (
        <div className="trainer">
          <Board
            key={puzzle.id}
            fen={puzzle.fen}
            orientation={puzzle.color}
            disabled={attempt !== null}
            highlight={attempt?.result === 'wrong' ? [puzzle.solution.slice(0, 2), puzzle.solution.slice(2, 4)] : []}
            onMove={answer}
          />
          <div className="trainer-side">
            <p className="prompt">
              <strong>
                {puzzle.color === 'white' ? 'White' : 'Black'} to move (move {puzzle.moveNumber}).
              </strong>{' '}
              In this game you played <strong>{puzzle.played}</strong>, a {puzzle.kind}. Find a better move.
            </p>
            {attempt?.result === 'correct' && <p className="feedback good">Correct, {attempt.played} is the engine's move.</p>}
            {attempt && puzzle.reason && (
              <p className="muted">
                <strong>{puzzle.type ? BLUNDER_TYPE_LABELS[puzzle.type] : 'Why'}:</strong> in the game, {puzzle.played}: {puzzle.reason}
              </p>
            )}
            {attempt?.result === 'wrong' && (
              <p className="feedback bad">
                {attempt.played ? `${attempt.played} isn't it. ` : ''}The engine's move was <strong>{san(puzzle.fen, puzzle.solution)}</strong> (highlighted).
                This one will come back soon.
              </p>
            )}
            <div className="trainer-actions">
              {attempt ? (
                <button className="primary" onClick={next}>
                  Next puzzle
                </button>
              ) : (
                <button className="link" onClick={() => answer(null)}>
                  Show me the answer
                </button>
              )}
              <a className="muted" href={puzzle.gameId} target="_blank" rel="noreferrer">
                Open the game
              </a>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
