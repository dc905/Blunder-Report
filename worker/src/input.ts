// The stats the app sends to the worker. Shared by both sides so they can't drift apart.
// Only computed numbers and opening names: no username, no game links, no moves.

export interface Rate {
  games: number;
  winRate: number; // 0..1
}

export interface SummaryInput {
  timeClass: string; // "all", "blitz", ...
  period: string; // "Sep 8 – Nov 30"
  overall: { games: number; wins: number; losses: number; draws: number; winRate: number };
  tilt: { afterWin: Rate; afterLoss: Rate; afterTwoPlusLosses: Rate; bySessionPosition: Rate[] };
  openings: { white: (Rate & { name: string })[]; black: (Rate & { name: string })[] };
  losses: { reason: string; share: number }[];
  engine?: {
    games: number;
    blundersPerGame: number;
    blunderRateByPhase: { opening: number; middlegame: number; endgame: number }; // blunders per move, 0..1
    blundersLowOnTimeShare: number; // 0..1
    blunderTypes?: BlunderTypeShares; // share of blunders by kind, 0..1 each
  };
}

export const BLUNDER_TYPE_KEYS = ['hungPiece', 'ignoredThreat', 'missedWin', 'missedMate', 'allowedMate', 'other'] as const;
export type BlunderTypeShares = { [K in (typeof BLUNDER_TYPE_KEYS)[number]]: number };

export const MAX_INPUT_BYTES = 8_000;

const isNum = (x: unknown, min = 0, max = Infinity): x is number =>
  typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max;
const isRate = (x: unknown): x is Rate =>
  typeof x === 'object' && x !== null && isNum((x as Rate).games, 0, 1e6) && isNum((x as Rate).winRate, 0, 1);
// Opening names and labels: plain words only, so the field can't carry instructions to the model.
const isLabel = (x: unknown): x is string => typeof x === 'string' && x.length <= 60 && /^[\p{L}\d '’+\-–.,/]*$/u.test(x);

/** Checks the shape strictly. Returns an error message, or null when valid. */
export function validateInput(x: unknown): string | null {
  if (typeof x !== 'object' || x === null) return 'Body must be a JSON object.';
  const s = x as SummaryInput;
  if (!isLabel(s.timeClass) || !isLabel(s.period)) return 'Invalid timeClass or period.';
  const o = s.overall;
  if (!o || ![o.games, o.wins, o.losses, o.draws].every((n) => isNum(n, 0, 1e6)) || !isNum(o.winRate, 0, 1))
    return 'Invalid overall record.';
  if (o.games < 1) return 'No games to summarize.';
  const t = s.tilt;
  if (!t || ![t.afterWin, t.afterLoss, t.afterTwoPlusLosses].every(isRate)) return 'Invalid tilt stats.';
  if (!Array.isArray(t.bySessionPosition) || t.bySessionPosition.length > 10 || !t.bySessionPosition.every(isRate))
    return 'Invalid session stats.';
  for (const side of ['white', 'black'] as const) {
    const list = s.openings?.[side];
    if (!Array.isArray(list) || list.length > 8 || !list.every((op) => isRate(op) && isLabel(op.name)))
      return `Invalid ${side} openings.`;
  }
  if (!Array.isArray(s.losses) || s.losses.length > 10 || !s.losses.every((l) => isLabel(l?.reason) && isNum(l?.share, 0, 1)))
    return 'Invalid loss reasons.';
  if (s.engine !== undefined) {
    const e = s.engine;
    const p = e?.blunderRateByPhase;
    if (
      !isNum(e?.games, 1, 1000) ||
      !isNum(e.blundersPerGame, 0, 100) ||
      !p ||
      ![p.opening, p.middlegame, p.endgame].every((n) => isNum(n, 0, 1)) ||
      !isNum(e.blundersLowOnTimeShare, 0, 1)
    )
      return 'Invalid engine stats.';
    if (e.blunderTypes !== undefined) {
      const t = e.blunderTypes as Record<string, unknown>;
      if (
        typeof t !== 'object' || t === null ||
        Object.keys(t).length !== BLUNDER_TYPE_KEYS.length ||
        !BLUNDER_TYPE_KEYS.every((k) => isNum(t[k], 0, 1))
      )
        return 'Invalid blunder types.';
    }
  }
  return null;
}
