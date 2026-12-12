import { describe, expect, it } from 'vitest';
import parity from '../test/riskParity.json';
import { predictRisk, riskDrivers, scorePlayerMoves, scorePlayerMovesAsync, situations, type RiskModel, type ScoredMove } from './riskModel';
import { FEATURE_NAMES } from './riskFeatures';
import type { Game } from './types';

// A hand-made model: low clock and the endgame raise risk, a rating advantage lowers it.
const coef = FEATURE_NAMES.map((f) => ({ low_clock: 0.8, phase_endgame: 0.5, rating_diff: -0.3 })[f as string] ?? 0);
const MODEL: RiskModel = {
  version: 1,
  features: [...FEATURE_NAMES],
  mean: FEATURE_NAMES.map(() => 0),
  scale: FEATURE_NAMES.map(() => 1),
  coef,
  intercept: -4,
  base_rate: 0.03,
};

describe('predictRisk', () => {
  it('is the logistic function of the standardized dot product', () => {
    const x = FEATURE_NAMES.map(() => 0);
    expect(predictRisk(MODEL, x)).toBeCloseTo(1 / (1 + Math.exp(4)));
    x[FEATURE_NAMES.indexOf('low_clock')] = 1;
    expect(predictRisk(MODEL, x)).toBeCloseTo(1 / (1 + Math.exp(3.2)));
    const scaled = { ...MODEL, mean: MODEL.mean.map(() => 1), scale: MODEL.scale.map(() => 2) };
    // low_clock: (1 - 1) / 2 = 0; endgame: 0.5 × (0 - 1) / 2 = -0.25; rating: -0.3 × (0 - 1) / 2 = +0.15
    expect(predictRisk(scaled, x)).toBeCloseTo(1 / (1 + Math.exp(4.1)), 6);
  });
});

describe('scorePlayerMoves', () => {
  it("scores only the player's own moves", () => {
    const c = parity.cases[1]; // 90 half-moves, 3+0
    const game = {
      id: 'g1', pgn: c.pgn, color: 'black', myRating: c.black, opponentRating: c.white, timeControl: { base: 180, increment: 0 },
    } as Game;
    const moves = scorePlayerMoves(MODEL, [game]);
    expect(moves).toHaveLength(45);
    expect(moves.every((m) => m.color === 'black' && m.risk > 0 && m.risk < 1)).toBe(true);
    expect(scorePlayerMoves(MODEL, [{ ...game, pgn: null }])).toEqual([]);
  });

  it('gives the same result in chunks, and can be cancelled', async () => {
    const c = parity.cases[1];
    const game = { id: 'g1', pgn: c.pgn, color: 'white', myRating: c.white, opponentRating: c.black, timeControl: { base: 180, increment: 0 } } as Game;
    const games = [game, { ...game, id: 'g2' }, { ...game, id: 'g3' }];
    expect(await scorePlayerMovesAsync(MODEL, games, undefined, 2)).toEqual(scorePlayerMoves(MODEL, games));
    expect(await scorePlayerMovesAsync(MODEL, games, { cancelled: true })).toEqual([]);
  });
});

describe('situations and drivers', () => {
  const move = (phase: ScoredMove['phase'], lowClock: boolean, risk: number) => ({ phase, lowClock, risk }) as ScoredMove;

  it('ranks phase × clock situations by risk, relative to the average', () => {
    const moves = [
      ...Array.from({ length: 30 }, () => move('middlegame', false, 0.02)),
      ...Array.from({ length: 20 }, () => move('endgame', true, 0.08)),
      ...Array.from({ length: 5 }, () => move('opening', true, 0.5)), // too few to report
    ];
    const s = situations(moves);
    expect(s.map((x) => `${x.phase}/${x.lowClock}`)).toEqual(['endgame/true', 'middlegame/false']);
    const avg = (30 * 0.02 + 20 * 0.08 + 5 * 0.5) / 55;
    expect(s[0].relative).toBeCloseTo(0.08 / avg);
    expect(s[0].share).toBeCloseTo(20 / 55);
  });

  it('describes the strongest drivers in the direction that raises risk', () => {
    const d = riskDrivers(MODEL, 3);
    expect(d.map((x) => x.label)).toEqual(['being low on time', 'being in the endgame', 'facing a stronger opponent']);
    expect(d[0].factor).toBeCloseTo(Math.exp(0.8));
  });
});
