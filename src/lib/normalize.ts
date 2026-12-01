import { parseTimeControl } from './pgn';
import type { ChessComGame, Color, Game, Outcome } from './types';

// Result codes Chess.com uses for drawn games.
const DRAW_RESULTS = new Set([
  'agreed',
  'repetition',
  'stalemate',
  'insufficient',
  '50move',
  'timevsinsufficient',
]);

// Words that end the "family" part of an opening name.
const FAMILY_ENDINGS = new Set(['Defense', 'Opening', 'Game', 'Gambit', 'Attack', 'System']);

/** Aborted games (cancelled in the first moves) don't count as a win, loss or draw on Chess.com. */
export function isAborted(raw: ChessComGame): boolean {
  return raw.white.result === 'aborted' || raw.black.result === 'aborted';
}

// Words that start some opening names but don't change the family: "Closed Sicilian Defense" is still a Sicilian.
const NAME_PREFIXES = new Set(['Closed', 'Open']);

export function toOutcome(result: string): Outcome {
  if (result === 'win') return 'win';
  if (DRAW_RESULTS.has(result)) return 'draw';
  return 'loss';
}

/** "https://www.chess.com/openings/Sicilian-Defense-Najdorf-Variation-6.Be3" -> "Sicilian Defense Najdorf Variation" */
export function openingName(ecoUrl: string | undefined): string {
  if (!ecoUrl) return 'Unknown';
  const slug = ecoUrl.split('/').filter(Boolean).pop() ?? '';
  const words: string[] = [];
  for (const word of slug.split('-')) {
    if (/^\d/.test(word)) break; // stop at move notation like "3...Nf6"
    if (word) words.push(word);
  }
  return words.length ? words.join(' ') : 'Unknown';
}

/** "Sicilian Defense Najdorf Variation" -> "Sicilian Defense" */
export function openingFamily(name: string): string {
  let words = name.split(' ');
  if (words.length > 2 && NAME_PREFIXES.has(words[0])) words = words.slice(1);
  const end = words.findIndex((w) => FAMILY_ENDINGS.has(w));
  if (end >= 0) return words.slice(0, end + 1).join(' ');
  return words.slice(0, 2).join(' ');
}

/** Converts a raw Chess.com game into a Game seen from `username`'s side. Returns null if they didn't play in it. */
export function normalizeGame(raw: ChessComGame, username: string): Game | null {
  const me = username.toLowerCase();
  let color: Color;
  if (raw.white.username.toLowerCase() === me) color = 'white';
  else if (raw.black.username.toLowerCase() === me) color = 'black';
  else return null;

  const mine = raw[color];
  const theirs = raw[color === 'white' ? 'black' : 'white'];
  const outcome = toOutcome(mine.result);
  const opening = openingName(raw.eco);

  return {
    id: raw.url,
    endTime: raw.end_time,
    timeClass: raw.time_class,
    rated: raw.rated,
    color,
    outcome,
    myRating: mine.rating,
    opponentRating: theirs.rating,
    opening,
    openingFamily: openingFamily(opening),
    // The loser's result code says how the game ended (e.g. "timeout"); for draws both sides share it.
    endReason: outcome === 'win' ? theirs.result : mine.result,
    pgn: raw.pgn ?? null,
    timeControl: parseTimeControl(raw.time_control),
  };
}

/** Keeps standard chess games only, normalized and sorted oldest -> newest. */
export function normalizeGames(raw: ChessComGame[], username: string): Game[] {
  return raw
    .filter((g) => g.rules === 'chess' && !isAborted(g))
    .map((g) => normalizeGame(g, username))
    .filter((g): g is Game => g !== null)
    .sort((a, b) => a.endTime - b.endTime);
}
