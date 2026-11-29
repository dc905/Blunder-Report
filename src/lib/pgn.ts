import { Chess } from 'chess.js';
import type { Color } from './types';

export interface TimeControl {
  base: number; // seconds
  increment: number; // seconds per move
}

/** "300+2" -> { base: 300, increment: 2 }, "600" -> { base: 600, increment: 0 }. Daily games ("1/86400") -> null. */
export function parseTimeControl(tc: string | undefined): TimeControl | null {
  if (!tc || tc.includes('/')) return null;
  const [base, inc] = tc.split('+').map(Number);
  if (!Number.isFinite(base) || base <= 0) return null;
  return { base, increment: Number.isFinite(inc) ? inc : 0 };
}

/** "0:04:58.1" -> 298.1 seconds */
export function parseClock(text: string): number {
  return text.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

/** One half-move of a game. */
export interface Ply {
  index: number; // 0-based half-move index
  moveNumber: number; // full-move number shown in notation (1. e4 e5 -> both are move 1)
  color: Color; // side that played this move
  san: string; // "Nf3"
  uci: string; // "g1f3"
  fenBefore: string;
  fenAfter: string;
  clock: number | null; // seconds left for the mover after this move, if the PGN has clocks
}

const CLOCK_RE = /\[%clk\s+([\d:.]+)\]/g;

/** Replays a Chess.com PGN and returns every half-move with positions and clock times. */
export function parsePgn(pgn: string): Ply[] {
  const chess = new Chess();
  chess.loadPgn(pgn);
  const moves = chess.history({ verbose: true });

  // Chess.com writes one {[%clk ...]} comment after every move, in order.
  const clocks = [...pgn.matchAll(CLOCK_RE)].map((m) => parseClock(m[1]));
  const hasClocks = clocks.length === moves.length;

  return moves.map((m, i) => ({
    index: i,
    moveNumber: Math.floor(i / 2) + 1,
    color: m.color === 'w' ? 'white' : 'black',
    san: m.san,
    uci: m.from + m.to + (m.promotion ?? ''),
    fenBefore: m.before,
    fenAfter: m.after,
    clock: hasClocks ? clocks[i] : null,
  }));
}
