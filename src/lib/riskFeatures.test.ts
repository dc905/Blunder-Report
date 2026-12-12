import { describe, expect, it } from 'vitest';
import parity from '../test/riskParity.json';
import { extractRiskFeatures, FEATURE_NAMES } from './riskFeatures';

describe('riskFeatures matches the Python training code', () => {
  it('uses the same feature names, in the same order', () => {
    expect([...FEATURE_NAMES]).toEqual(parity.feature_names);
  });

  it.each(parity.cases.map((c, i) => [i, c] as const))('case %i: every feature of every move', (_, c) => {
    const ts = extractRiskFeatures(c.pgn, c.time_control, c.white, c.black);
    expect(ts).toHaveLength(c.features.length);
    ts.forEach((move, ply) => {
      move.values.forEach((v, j) => {
        expect(v, `ply ${ply} ${FEATURE_NAMES[j]}`).toBeCloseTo(c.features[ply][j], 6);
      });
    });
  });

  it('can compute one side only, with identical values', () => {
    const c = parity.cases[1];
    const all = extractRiskFeatures(c.pgn, c.time_control, c.white, c.black);
    const black = extractRiskFeatures(c.pgn, c.time_control, c.white, c.black, 'black');
    expect(black).toEqual(all.filter((m) => m.color === 'black'));
  });

  it('returns nothing for daily games or games without clocks', () => {
    expect(extractRiskFeatures(parity.cases[0].pgn, '1/86400', 1500, 1500)).toEqual([]);
    expect(extractRiskFeatures('1. e4 e5 *', '180', 1500, 1500)).toEqual([]);
  });
});
