import { extractRiskFeatures, type MoveFeatures } from './riskFeatures';
import type { Game } from './types';

// The logistic regression exported by ml/blunder_risk/train.py (fit_export).
export interface RiskModel {
  version: number;
  features: string[];
  mean: number[];
  scale: number[];
  coef: number[];
  intercept: number;
  base_rate: number;
  trained_on?: { games: number; moves: number; blunders: number; time_class: string; date: string };
  cv?: { [model: string]: { roc_auc: number; average_precision: number; brier: number; log_loss: number } };
}

/** Probability that a move is a blunder: the same formula as predict() in train.py. */
export function predictRisk(model: RiskModel, values: number[]): number {
  let z = model.intercept;
  for (let i = 0; i < model.coef.length; i++) z += (model.coef[i] * (values[i] - model.mean[i])) / model.scale[i];
  return 1 / (1 + Math.exp(-z));
}

export interface ScoredMove extends MoveFeatures {
  gameId: string;
  risk: number;
  lowClock: boolean;
}

/** Scores every move the player made in one game. */
export function scoreGame(model: RiskModel, g: Game): ScoredMove[] {
  if (!g.pgn || !g.timeControl) return [];
  const low = model.features.indexOf('low_clock');
  const tc = g.timeControl.increment ? `${g.timeControl.base}+${g.timeControl.increment}` : `${g.timeControl.base}`;
  const [white, black] = g.color === 'white' ? [g.myRating, g.opponentRating] : [g.opponentRating, g.myRating];
  return extractRiskFeatures(g.pgn, tc, white, black, g.color).map((m) => ({
    ...m,
    gameId: g.id,
    risk: predictRisk(model, m.values),
    lowClock: m.values[low] === 1,
  }));
}

/** Scores every move the player made in these games. */
export function scorePlayerMoves(model: RiskModel, games: Game[]): ScoredMove[] {
  return games.flatMap((g) => scoreGame(model, g));
}

/** Same, a few games at a time, yielding to the browser in between so the page stays responsive. */
export async function scorePlayerMovesAsync(model: RiskModel, games: Game[], signal?: { cancelled: boolean }, chunk = 2): Promise<ScoredMove[]> {
  const out: ScoredMove[] = [];
  for (let i = 0; i < games.length; i += chunk) {
    if (signal?.cancelled) return out;
    for (const g of games.slice(i, i + chunk)) out.push(...scoreGame(model, g));
    await new Promise((r) => setTimeout(r, 0));
  }
  return out;
}

export interface Situation {
  phase: 'opening' | 'middlegame' | 'endgame';
  lowClock: boolean;
  moves: number;
  share: number; // of all the player's moves
  risk: number; // average predicted blunder probability
  relative: number; // risk / the player's average risk
}

/** Average risk in each phase × clock situation, riskiest first. Situations with few moves are left out. */
export function situations(moves: ScoredMove[], minMoves = 15): Situation[] {
  if (!moves.length) return [];
  const average = moves.reduce((s, m) => s + m.risk, 0) / moves.length;
  const groups = new Map<string, ScoredMove[]>();
  for (const m of moves) {
    const key = `${m.phase}|${m.lowClock}`;
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  return [...groups.entries()]
    .map(([key, list]) => {
      const [phase, low] = key.split('|');
      const risk = list.reduce((s, m) => s + m.risk, 0) / list.length;
      return { phase: phase as Situation['phase'], lowClock: low === 'true', moves: list.length, share: list.length / moves.length, risk, relative: risk / average };
    })
    .filter((s) => s.moves >= minMoves)
    .sort((a, b) => b.risk - a.risk);
}

const LABELS: { [feature: string]: [up: string, down: string] } = {
  clock_frac: ['more of the clock left', 'less of the clock left'],
  low_clock: ['being low on time', 'not being low on time'],
  low_clock_middlegame: ['being low on time in the middlegame', 'not being low on time in the middlegame'],
  spent_frac: ['thinking longer on the move', 'moving faster'],
  phase_opening: ['being in the opening', 'being out of the opening'],
  phase_endgame: ['being in the endgame', 'being out of the endgame'],
  pieces: ['more pieces on the board', 'fewer pieces on the board'],
  material_diff: ['being ahead in material', 'being behind in material'],
  legal_moves: ['more possible moves', 'fewer possible moves'],
  captures: ['more possible captures', 'fewer possible captures'],
  in_check: ['being in check', 'not being in check'],
  move_number: ['later moves', 'earlier moves'],
  rating_diff: ['facing a weaker opponent', 'facing a stronger opponent'],
  log_base: ['longer time controls', 'shorter time controls'],
};

export interface Driver {
  feature: string;
  label: string; // the direction that raises risk, in words
  factor: number; // odds multiplier for a one-standard-deviation change in that direction (>= 1)
}

/** What raises blunder risk most, according to the model (one standard deviation, everything else equal). */
export function riskDrivers(model: RiskModel, top = 5): Driver[] {
  return model.features
    .map((feature, i) => {
      const c = model.coef[i];
      const [up, down] = LABELS[feature] ?? [feature, `less ${feature}`];
      return { feature, label: c >= 0 ? up : down, factor: Math.exp(Math.abs(c)) };
    })
    .sort((a, b) => b.factor - a.factor)
    .slice(0, top);
}
