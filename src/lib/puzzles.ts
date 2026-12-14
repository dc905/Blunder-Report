import type { GameReview, MoveKind } from './analysis';
import type { BlunderType } from './blunderTypes';
import type { Color } from './types';

// Puzzles come from your own mistakes: the position you faced, and the engine's better move.
// They're scheduled with a Leitner box system, a simple form of spaced repetition:
// get it right and it comes back later and later; get it wrong and it comes back soon.

export interface Puzzle {
  id: string; // gameId + ply, stable across reviews
  gameId: string;
  fen: string; // position before your move
  solution: string; // engine's move, UCI
  played: string; // what you actually played, SAN
  moveNumber: number;
  color: Color; // side to move = your side
  kind: MoveKind;
  type?: BlunderType; // why the original move was bad (older saved puzzles may not have it)
  reason?: string;
  box: number; // 0 = new, 1..5 = how well you know it
  due: number; // epoch ms
  attempts: number;
  solved: number;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** How long to wait before showing a puzzle again, by box. */
export const INTERVALS = [0, DAY, 3 * DAY, 7 * DAY, 21 * DAY, 60 * DAY];
export const RETRY_DELAY = 10 * MINUTE;

/** Turns engine reviews into puzzles. Only blunders and mistakes that have a known better move. */
export function puzzlesFromReviews(reviews: GameReview[], now: number): Puzzle[] {
  return reviews.flatMap((r) =>
    r.reviews
      .filter((m) => (m.kind === 'blunder' || m.kind === 'mistake') && m.bestMove)
      .map((m) => ({
        id: `${m.gameId}#${m.ply}`,
        gameId: m.gameId,
        fen: m.fenBefore,
        solution: m.bestMove!,
        played: m.san,
        moveNumber: m.moveNumber,
        color: (m.fenBefore.split(' ')[1] === 'w' ? 'white' : 'black') as Color,
        kind: m.kind,
        ...(m.type && { type: m.type, reason: m.reason }),
        box: 0,
        due: now,
        attempts: 0,
        solved: 0,
      })),
  );
}

/** Adds new puzzles without resetting progress on ones you've already seen. */
export function mergePuzzles(existing: Puzzle[], incoming: Puzzle[]): Puzzle[] {
  const byId = new Map(incoming.map((p) => [p.id, p]));
  const known = new Set(existing.map((p) => p.id));
  // Keep progress, but fill in explanations for puzzles saved before they existed.
  const updated = existing.map((p) => {
    const fresh = byId.get(p.id);
    return !p.type && fresh?.type ? { ...p, type: fresh.type, reason: fresh.reason } : p;
  });
  return [...updated, ...incoming.filter((p) => !known.has(p.id))];
}

/** Moves a puzzle to its next box after an attempt. */
export function schedule(p: Puzzle, correct: boolean, now: number): Puzzle {
  const box = correct ? Math.min(p.box + 1, INTERVALS.length - 1) : 1;
  return {
    ...p,
    box,
    due: now + (correct ? INTERVALS[box] : RETRY_DELAY),
    attempts: p.attempts + 1,
    solved: p.solved + (correct ? 1 : 0),
  };
}

/**
 * Puzzles due now: blunders first, then the ones due longest ago.
 * With a focus type, only puzzles of that type (e.g. just your hung pieces).
 */
export function duePuzzles(puzzles: Puzzle[], now: number, focus: BlunderType | null = null): Puzzle[] {
  const weight = (p: Puzzle) => (p.kind === 'blunder' ? 0 : 1);
  return puzzles
    .filter((p) => p.due <= now && (!focus || p.type === focus))
    .sort((a, b) => weight(a) - weight(b) || a.due - b.due);
}

/** How many puzzles of each type, for the focus picker. */
export function countByType(puzzles: Puzzle[]): Partial<Record<BlunderType, number>> {
  const out: Partial<Record<BlunderType, number>> = {};
  for (const p of puzzles) if (p.type) out[p.type] = (out[p.type] ?? 0) + 1;
  return out;
}

// ---------- Saving in the browser ----------

const key = (username: string) => `blunder-report:puzzles:${username.toLowerCase()}`;

/** Browser storage can be missing or full; puzzles then just last for the visit. */
export function loadPuzzles(username: string, storage: Storage | undefined = globalThis.localStorage): Puzzle[] {
  try {
    const raw = storage?.getItem(key(username));
    return raw ? (JSON.parse(raw) as Puzzle[]) : [];
  } catch {
    return [];
  }
}

export function savePuzzles(username: string, puzzles: Puzzle[], storage: Storage | undefined = globalThis.localStorage) {
  try {
    storage?.setItem(key(username), JSON.stringify(puzzles));
  } catch {
    // Ignore: storage full or blocked.
  }
}
