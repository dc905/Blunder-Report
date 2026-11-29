import { describe, expect, it } from 'vitest';
import { SCHOLARS_MATE } from '../test/fixtures';
import { parseClock, parsePgn, parseTimeControl } from './pgn';

describe('parseTimeControl', () => {
  it('reads base and increment', () => {
    expect(parseTimeControl('300+2')).toEqual({ base: 300, increment: 2 });
    expect(parseTimeControl('600')).toEqual({ base: 600, increment: 0 });
  });

  it('ignores daily games', () => {
    expect(parseTimeControl('1/86400')).toBeNull();
    expect(parseTimeControl(undefined)).toBeNull();
  });
});

describe('parseClock', () => {
  it('converts h:mm:ss.s to seconds', () => {
    expect(parseClock('0:04:58.1')).toBeCloseTo(298.1);
    expect(parseClock('1:00:00')).toBe(3600);
  });
});

describe('parsePgn', () => {
  it('replays every half-move with clocks', () => {
    const plies = parsePgn(SCHOLARS_MATE);
    expect(plies).toHaveLength(7);
    expect(plies[0]).toMatchObject({ moveNumber: 1, color: 'white', san: 'e4', uci: 'e2e4', clock: 299.9 });
    expect(plies[1]).toMatchObject({ moveNumber: 1, color: 'black', san: 'e5', clock: 298.1 });
    expect(plies[6]).toMatchObject({ moveNumber: 4, color: 'white', san: 'Qxf7#', uci: 'h5f7' });
    expect(plies[1].fenBefore).toBe(plies[0].fenAfter);
  });

  it('works without clocks', () => {
    const plies = parsePgn('1. d4 d5 2. c4 *');
    expect(plies.map((p) => p.clock)).toEqual([null, null, null]);
  });
});
