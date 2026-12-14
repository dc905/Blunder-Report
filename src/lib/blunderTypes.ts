import { Chess, type Move, type PieceSymbol, type Square } from 'chess.js';

/**
 * Explains *why* a move was a blunder, using only the board (no extra engine calls).
 * The kinds are the ones that matter most below ~1500: hanging pieces, ignoring the
 * opponent's threat, missing a free win, and walking into mate.
 */
export type BlunderType = 'allowed-mate' | 'hung-piece' | 'ignored-threat' | 'missed-mate' | 'missed-win' | 'other';

export const BLUNDER_TYPE_LABELS: Record<BlunderType, string> = {
  'allowed-mate': 'Allowed checkmate',
  'hung-piece': 'Hung a piece',
  'ignored-threat': "Ignored opponent's threat",
  'missed-mate': 'Missed checkmate',
  'missed-win': 'Missed winning material',
  other: 'Positional / deeper tactic',
};

/** One habit to fix each type, shown next to the player's most common one. */
export const BLUNDER_TYPE_HABITS: Record<BlunderType, string> = {
  'allowed-mate': 'Before every move, look at every check your opponent could give in reply.',
  'hung-piece': 'Before you let go of a piece, ask: "Is the square I\'m moving to defended? Did I leave anything undefended?"',
  'ignored-threat': 'Start every move by asking: "What does my opponent\'s last move attack?"',
  'missed-mate': 'Look at all your checks first, every move. Forcing moves before anything else.',
  'missed-win': 'Scan for captures every move: is any enemy piece undefended or attacked more than it is defended?',
  other: 'Review these games slowly; these mistakes come from plans and deeper tactics.',
};

const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const NAME: Record<PieceSymbol, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

/** Smallest material swing we call "losing/winning a piece" (2 = more than a pawn). */
const MIN_GAIN = 2;

export interface BlunderExplanation {
  type: BlunderType;
  reason: string; // one plain-language sentence
}

interface Capture {
  move: Move;
  gain: number; // material won, after a simple recapture check
}

/** Best capture for the side to move, estimated as value taken minus the attacker if the square is defended. */
function bestCapture(chess: Chess): Capture | null {
  let best: Capture | null = null;
  for (const move of chess.moves({ verbose: true })) {
    if (!move.captured) continue;
    const taken = VALUE[move.captured];
    chess.move(move);
    const defended = chess.isAttacked(move.to, chess.turn());
    chess.undo();
    const gain = taken - (defended ? VALUE[move.piece] : 0);
    if (!best || gain > best.gain) best = { move, gain };
  }
  return best;
}

/** Same position but with the other side to move (a "null move"), or null if that's illegal. */
function passTurn(fen: string): Chess | null {
  const parts = fen.split(' ');
  parts[1] = parts[1] === 'w' ? 'b' : 'w';
  parts[3] = '-';
  try {
    const chess = new Chess(parts.join(' '));
    return chess.isCheck() ? null : chess; // side that just "passed" can't be left in check
  } catch {
    return null;
  }
}

function mateInOne(chess: Chess): Move | null {
  for (const move of chess.moves({ verbose: true })) {
    chess.move(move);
    const mate = chess.isCheckmate();
    chess.undo();
    if (mate) return move;
  }
  return null;
}

/**
 * @param fenBefore position the player faced
 * @param san the move they played
 * @param bestMove engine's move in that position (UCI), if known
 */
export function explainBlunder(fenBefore: string, san: string, bestMove: string | null): BlunderExplanation {
  // 1. Missed mate in one.
  const myMate = mateInOne(new Chess(fenBefore));
  if (myMate && myMate.san !== san) {
    return { type: 'missed-mate', reason: `${myMate.san} was checkmate.` };
  }

  const after = new Chess(fenBefore);
  try {
    after.move(san);
  } catch {
    return { type: 'other', reason: 'This move lost a lot of ground.' };
  }

  // 2. Walked into mate in one.
  const theirMate = mateInOne(new Chess(after.fen()));
  if (theirMate) {
    return { type: 'allowed-mate', reason: `This allows ${theirMate.san}, checkmate.` };
  }

  // 3. Opponent can now win material.
  const threat = bestCapture(new Chess(after.fen()));
  if (threat && threat.gain >= MIN_GAIN) {
    const piece = NAME[threat.move.captured!];
    const square = threat.move.to as Square;
    // Was that piece already en prise before the move (and the move didn't fix it)?
    const pre = passTurn(fenBefore);
    const preThreat = pre ? bestCapture(pre) : null;
    const movedFrom = new Chess(fenBefore).move(san).from;
    const sameTarget =
      preThreat && preThreat.gain >= MIN_GAIN && preThreat.move.to === square && movedFrom !== square;
    if (sameTarget) {
      return {
        type: 'ignored-threat',
        reason: `Your ${piece} on ${square} was already under attack, and ${threat.move.san} takes it.`,
      };
    }
    const defended = threat.gain < VALUE[threat.move.captured!];
    return {
      type: 'hung-piece',
      reason: defended
        ? `This lets ${threat.move.san} win your ${piece} on ${square} for less.`
        : `This leaves your ${piece} on ${square} undefended: ${threat.move.san} takes it for free.`,
    };
  }

  // 4. Missed a free win of material.
  if (bestMove) {
    const chess = new Chess(fenBefore);
    const best = bestCapture(chess);
    let bestSan: string | null = null;
    try {
      bestSan = chess.move({ from: bestMove.slice(0, 2), to: bestMove.slice(2, 4), promotion: bestMove[4] }).san;
    } catch {
      bestSan = null;
    }
    if (best && best.gain >= MIN_GAIN && best.move.san !== san) {
      return {
        type: 'missed-win',
        reason: `${best.move.san} won a ${NAME[best.move.captured!]}${bestSan && bestSan !== best.move.san ? ` (engine's top move: ${bestSan})` : ''}.`,
      };
    }
    if (bestSan) return { type: 'other', reason: `${bestSan} was much stronger; the difference is deeper than one move.` };
  }

  return { type: 'other', reason: 'The engine sees a problem deeper than one move.' };
}
