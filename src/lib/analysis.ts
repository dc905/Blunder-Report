import { Chess } from 'chess.js';
import type { EngineScore, Evaluator } from './engine';
import { BLUNDER_TYPE_HABITS, BLUNDER_TYPE_LABELS, explainBlunder, type BlunderType } from './blunderTypes';
import { parsePgn } from './pgn';
import type { Game } from './types';

// ---------- Scoring ----------

/**
 * Converts an engine score into "winning chances" between -1 (lost) and +1 (won),
 * from the side to move's point of view. Same curve Lichess uses, so a 100cp edge
 * matters more in a level position than in an already-winning one.
 */
export function winChances(score: EngineScore): number {
  if ('mate' in score) {
    if (score.mate === 0) return -1; // side to move is checkmated
    return score.mate > 0 ? 1 : -1;
  }
  const cp = Math.max(-1000, Math.min(1000, score.cp));
  return 2 / (1 + Math.exp(-0.00368208 * cp)) - 1;
}

export type MoveKind = 'blunder' | 'mistake' | 'inaccuracy';

/** Thresholds on the drop in winning chances (scale -1..1), as on Lichess. */
export function classify(drop: number): MoveKind | null {
  if (drop >= 0.3) return 'blunder';
  if (drop >= 0.2) return 'mistake';
  if (drop >= 0.1) return 'inaccuracy';
  return null;
}

// ---------- Context of a move ----------

export type Phase = 'opening' | 'middlegame' | 'endgame';

/** Opening = first 10 moves; endgame = 6 or fewer queens/rooks/bishops/knights left on the board. */
export function phaseOf(fen: string, moveNumber: number): Phase {
  if (moveNumber <= 10) return 'opening';
  const board = fen.split(' ')[0];
  const pieces = (board.match(/[qrbnQRBN]/g) ?? []).length;
  return pieces <= 6 ? 'endgame' : 'middlegame';
}

/** Low on time: 10 seconds or less, or 10% of the starting clock (counting at most 30 seconds as low). */
export function isLowOnTime(clock: number | null, base: number | null): boolean {
  if (clock === null || base === null) return false;
  return clock <= Math.min(base * 0.1, 30) || clock <= 10;
}

// ---------- Analysing a game ----------

export interface MoveReview {
  gameId: string;
  ply: number;
  moveNumber: number;
  san: string;
  kind: MoveKind;
  drop: number; // lost winning chances, 0..2
  phase: Phase;
  lowOnTime: boolean;
  clock: number | null;
  fenBefore: string; // position the player faced: reused later for puzzles
  bestMove: string | null; // engine's move in that position (UCI)
  type?: BlunderType; // why it went wrong (blunders and mistakes only)
  reason?: string; // one plain-language sentence
}

export interface GameReview {
  gameId: string;
  endTime?: number; // unix seconds, for trends
  movesPlayed: number; // the player's own moves
  reviews: MoveReview[]; // only inaccuracies, mistakes and blunders
}

/** Score of a position for the side to move, without the engine when the game is over. */
function terminalScore(fen: string): EngineScore | null {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) return { mate: 0 };
  if (chess.isDraw() || chess.isStalemate()) return { cp: 0 };
  return null;
}

/**
 * Evaluates every position in the game and reviews the player's own moves.
 * Each position is evaluated once: the position after a move is the one before the next.
 */
export async function reviewGame(
  game: Pick<Game, 'id' | 'pgn' | 'color' | 'timeControl'> & Partial<Pick<Game, 'endTime'>>,
  evaluator: Evaluator,
  onProgress?: (done: number, total: number) => void,
): Promise<GameReview> {
  if (!game.pgn) return { gameId: game.id, movesPlayed: 0, reviews: [] };
  const plies = parsePgn(game.pgn);
  const fens = plies.length ? [plies[0].fenBefore, ...plies.map((p) => p.fenAfter)] : [];

  const evals: { chances: number; bestMove: string | null }[] = [];
  for (let i = 0; i < fens.length; i++) {
    const terminal = terminalScore(fens[i]);
    if (terminal) evals.push({ chances: winChances(terminal), bestMove: null });
    else {
      const result = await evaluator.evaluate(fens[i]);
      evals.push({ chances: winChances(result.score), bestMove: result.bestMove });
    }
    onProgress?.(i + 1, fens.length);
  }

  const base = game.timeControl?.base ?? null;
  const mine = plies.filter((p) => p.color === game.color);
  const reviews: MoveReview[] = [];
  for (const p of mine) {
    const drop = moveDrop(evals[p.index].chances, evals[p.index + 1].chances);
    const kind = classify(drop);
    if (!kind) continue;
    const bestMove = evals[p.index].bestMove;
    const why = kind === 'inaccuracy' ? null : explainBlunder(p.fenBefore, p.san, bestMove);
    reviews.push({
      gameId: game.id,
      ply: p.index,
      moveNumber: p.moveNumber,
      san: p.san,
      kind,
      drop,
      phase: phaseOf(p.fenBefore, p.moveNumber),
      lowOnTime: isLowOnTime(p.clock, base),
      clock: p.clock,
      fenBefore: p.fenBefore,
      bestMove,
      ...(why && { type: why.type, reason: why.reason }),
    });
  }
  return { gameId: game.id, endTime: game.endTime, movesPlayed: mine.length, reviews };
}

/**
 * Both chances are from the side to move. Before the move that's the player; after it,
 * it's the opponent, so the player's chances after the move are the negation.
 */
export function moveDrop(beforeForMover: number, afterForOpponent: number): number {
  return Math.max(0, beforeForMover + afterForOpponent);
}

// ---------- Summary across games ----------

export interface BlunderSummary {
  games: number;
  movesPlayed: number;
  counts: { [K in MoveKind]: number };
  blundersPerGame: number;
  blundersByPhase: { [P in Phase]: number };
  movesByPhase: { [P in Phase]: number }; // denominator: how many of your moves were in each phase
  blundersLowOnTime: number;
  blundersByType: { [T in BlunderType]: number };
  trend: TrendPoint[]; // blunders per game, oldest first
  worst: MoveReview[]; // biggest drops first
}

export interface TrendPoint {
  label: string; // e.g. "Dec 7"
  games: number;
  blundersPerGame: number;
}

/** Splits reviewed games (in time order) into up to 5 equal chunks and measures each one. */
export function blunderTrend(reviews: GameReview[]): TrendPoint[] {
  const sorted = [...reviews].sort((a, b) => (a.endTime ?? 0) - (b.endTime ?? 0));
  if (sorted.length < 6) return [];
  const chunks = Math.min(5, Math.floor(sorted.length / 3));
  const size = Math.ceil(sorted.length / chunks);
  const out: TrendPoint[] = [];
  for (let i = 0; i < sorted.length; i += size) {
    const part = sorted.slice(i, i + size);
    const blunders = part.reduce((n, r) => n + r.reviews.filter((m) => m.kind === 'blunder').length, 0);
    const end = part[part.length - 1].endTime;
    out.push({
      label: end ? new Date(end * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : `Games ${i + 1}–${i + part.length}`,
      games: part.length,
      blundersPerGame: blunders / part.length,
    });
  }
  return out;
}

/** Blunder type with the most blunders, ignoring "other" unless it's all there is. */
export function topBlunderType(s: Pick<BlunderSummary, 'blundersByType'>): BlunderType | null {
  const entries = (Object.entries(s.blundersByType) as [BlunderType, number][]).filter(([, n]) => n > 0);
  const named = entries.filter(([t]) => t !== 'other').sort((a, b) => b[1] - a[1]);
  if (named.length) return named[0][0];
  return entries.length ? 'other' : null;
}

export function summarize(reviews: GameReview[], movesByPhase: { [P in Phase]: number }): BlunderSummary {
  const all = reviews.flatMap((r) => r.reviews);
  const blunders = all.filter((m) => m.kind === 'blunder');
  const counts = { blunder: 0, mistake: 0, inaccuracy: 0 };
  for (const m of all) counts[m.kind]++;
  const byPhase = { opening: 0, middlegame: 0, endgame: 0 };
  for (const m of blunders) byPhase[m.phase]++;
  const byType: { [T in BlunderType]: number } = {
    'allowed-mate': 0, 'hung-piece': 0, 'ignored-threat': 0, 'missed-mate': 0, 'missed-win': 0, other: 0,
  };
  for (const m of blunders) byType[m.type ?? 'other']++;
  return {
    games: reviews.length,
    movesPlayed: reviews.reduce((n, r) => n + r.movesPlayed, 0),
    counts,
    blundersPerGame: reviews.length ? blunders.length / reviews.length : 0,
    blundersByPhase: byPhase,
    movesByPhase,
    blundersLowOnTime: blunders.filter((m) => m.lowOnTime).length,
    blundersByType: byType,
    trend: blunderTrend(reviews),
    worst: [...all].sort((a, b) => b.drop - a.drop).slice(0, 10),
  };
}

/** How many of the player's own moves fall in each phase (to turn blunder counts into rates). */
export function countMovesByPhase(games: Pick<Game, 'pgn' | 'color'>[]): { [P in Phase]: number } {
  const out = { opening: 0, middlegame: 0, endgame: 0 };
  for (const g of games) {
    if (!g.pgn) continue;
    for (const p of parsePgn(g.pgn)) if (p.color === g.color) out[phaseOf(p.fenBefore, p.moveNumber)]++;
  }
  return out;
}

/** Plain-language takeaways from a blunder summary. */
export function blunderInsights(s: BlunderSummary): string[] {
  const out: string[] = [];
  const total = s.counts.blunder;
  if (s.games === 0) return out;
  if (total === 0) return ['No blunders found in these games. Nice and solid.'];

  const top = topBlunderType(s);
  if (top && top !== 'other') {
    const share = Math.round((s.blundersByType[top] / total) * 100);
    out.push(`Your #1 problem: ${BLUNDER_TYPE_LABELS[top].toLowerCase()} (${share}% of your blunders). ${BLUNDER_TYPE_HABITS[top]}`);
  }

  out.push(`You make about ${s.blundersPerGame.toFixed(1)} blunders per game.`);

  if (s.trend.length >= 2) {
    const first = s.trend[0].blundersPerGame;
    const last = s.trend[s.trend.length - 1].blundersPerGame;
    if (last <= first * 0.8) out.push(`You're improving: from ${first.toFixed(1)} to ${last.toFixed(1)} blunders per game in your most recent games.`);
    else if (last >= first * 1.25) out.push(`Your blunders went up recently, from ${first.toFixed(1)} to ${last.toFixed(1)} per game. Slow down.`);
  }

  const rate = (p: Phase) => (s.movesByPhase[p] ? s.blundersByPhase[p] / s.movesByPhase[p] : 0);
  const phases: Phase[] = ['opening', 'middlegame', 'endgame'];
  const worstPhase = phases.filter((p) => s.movesByPhase[p] >= 20).sort((a, b) => rate(b) - rate(a))[0];
  if (worstPhase && rate(worstPhase) > 0) {
    out.push(
      `Your ${worstPhase} is the weak spot: ${(rate(worstPhase) * 100).toFixed(1)}% of your ${worstPhase} moves are blunders.`,
    );
  }

  const lowShare = s.blundersLowOnTime / total;
  if (lowShare >= 0.3) {
    out.push(`${Math.round(lowShare * 100)}% of your blunders happen when you're low on time. Save clock for the critical moments.`);
  }
  return out;
}
