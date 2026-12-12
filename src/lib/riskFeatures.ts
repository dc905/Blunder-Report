import { Chess, type Square } from 'chess.js';
import { isLowOnTime } from './analysis';
import { parseClock, parseTimeControl } from './pgn';

// TypeScript copy of ml/blunder_risk/features.py. The order is the order of the model's
// coefficients. A shared fixture (src/test/riskParity.json, written by the Python code)
// checks that both produce the same numbers.
export const FEATURE_NAMES = [
  'clock_frac',
  'low_clock',
  'low_clock_middlegame',
  'spent_frac',
  'phase_opening',
  'phase_endgame',
  'pieces',
  'material_diff',
  'legal_moves',
  'captures',
  'in_check',
  'move_number',
  'rating_diff',
  'log_base',
] as const;

export type FeatureName = (typeof FEATURE_NAMES)[number];

export interface MoveFeatures {
  ply: number; // 0-based half-move index
  color: 'white' | 'black';
  san: string;
  moveNumber: number;
  phase: 'opening' | 'middlegame' | 'endgame';
  clockBefore: number; // seconds
  values: number[]; // in FEATURE_NAMES order
}

const VALUES: { [piece: string]: number } = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const CLOCK_RE = /\[%clk\s+([\d:.]+)\]/g;
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

function positionFeatures(chess: Chess, moveNumber: number) {
  let pieces = 0;
  let mine = 0;
  let theirs = 0;
  const me = chess.turn();
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq) continue;
      if ('qrbn'.includes(sq.type)) pieces++;
      if (sq.color === me) mine += VALUES[sq.type];
      else theirs += VALUES[sq.type];
    }
  }
  const legal = chess.moves({ verbose: true });
  const phase = moveNumber <= 10 ? 'opening' : pieces <= 6 ? 'endgame' : 'middlegame';
  return {
    phase,
    phase_opening: phase === 'opening' ? 1 : 0,
    phase_endgame: phase === 'endgame' ? 1 : 0,
    pieces,
    material_diff: clamp(mine - theirs, -15, 15),
    legal_moves: legal.length,
    captures: legal.filter((m) => m.captured !== undefined).length,
    in_check: chess.inCheck() ? 1 : 0,
    move_number: Math.min(moveNumber, 80),
  } as const;
}

/**
 * Features of every half-move, from the PGN alone. [] when the game has no usable clocks.
 * Pass `only` to compute features for one side's moves (the slow part is listing legal moves).
 */
export function extractRiskFeatures(
  pgn: string,
  timeControl: string,
  whiteRating: number,
  blackRating: number,
  only?: 'white' | 'black',
): MoveFeatures[] {
  const tc = parseTimeControl(timeControl);
  if (!tc) return [];
  const game = new Chess();
  try {
    game.loadPgn(pgn);
  } catch {
    return [];
  }
  const moves = game.history({ verbose: true });
  const clocks = [...pgn.matchAll(CLOCK_RE)].map((m) => parseClock(m[1]));
  if (!moves.length || clocks.length !== moves.length) return [];

  const board = new Chess();
  const lastClock = { w: tc.base, b: tc.base };
  const out: MoveFeatures[] = [];
  moves.forEach((move, i) => {
    const color = board.turn();
    if (only && (color === 'w') !== (only === 'white')) {
      board.move({ from: move.from as Square, to: move.to as Square, promotion: move.promotion });
      lastClock[color] = clocks[i];
      return;
    }
    const moveNumber = Math.floor(i / 2) + 1;
    const before = lastClock[color];
    const spent = Math.max(0, before - clocks[i] + tc.increment);
    const mine = color === 'w' ? whiteRating : blackRating;
    const theirs = color === 'w' ? blackRating : whiteRating;
    const pos = positionFeatures(board, moveNumber);
    const f: Record<FeatureName, number> = {
      clock_frac: before / tc.base,
      low_clock: isLowOnTime(before, tc.base) ? 1 : 0,
      low_clock_middlegame: isLowOnTime(before, tc.base) && pos.phase === 'middlegame' ? 1 : 0,
      spent_frac: Math.min(1, spent / Math.max(before, 1)),
      phase_opening: pos.phase_opening,
      phase_endgame: pos.phase_endgame,
      pieces: pos.pieces,
      material_diff: pos.material_diff,
      legal_moves: pos.legal_moves,
      captures: pos.captures,
      in_check: pos.in_check,
      move_number: pos.move_number,
      rating_diff: clamp((mine - theirs) / 100, -8, 8),
      log_base: Math.log1p(tc.base),
    };
    board.move({ from: move.from as Square, to: move.to as Square, promotion: move.promotion });
    lastClock[color] = clocks[i];
    out.push({
      ply: i,
      color: color === 'w' ? 'white' : 'black',
      san: move.san,
      moveNumber,
      phase: pos.phase,
      clockBefore: before,
      values: FEATURE_NAMES.map((name) => f[name]),
    });
  });
  return out;
}
