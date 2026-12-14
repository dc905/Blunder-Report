import { describe, expect, it } from 'vitest';
import { validateInput } from '../../worker/src/input';
import type { BlunderSummary } from './analysis';
import { buildSummaryInput, periodLabel } from './summaryInput';
import type { Game, Outcome } from './types';

function game(i: number, outcome: Outcome, overrides: Partial<Game> = {}): Game {
  return {
    id: `https://www.chess.com/game/live/${i}`,
    endTime: Date.UTC(2026, 8, 8) / 1000 + i * 3600,
    timeClass: 'blitz',
    rated: true,
    color: i % 2 ? 'white' : 'black',
    outcome,
    myRating: 1200,
    opponentRating: 1200,
    opening: 'Sicilian Defense Najdorf Variation',
    openingFamily: 'Sicilian Defense',
    endReason: outcome === 'loss' ? 'timeout' : 'resigned',
    pgn: null,
    timeControl: { base: 180, increment: 0 },
    ...overrides,
  };
}

const games = Array.from({ length: 30 }, (_, i) => game(i, i % 3 === 0 ? 'loss' : 'win'));

describe('periodLabel', () => {
  it('shows the first and last game dates', () => {
    expect(periodLabel([game(0, 'win'), game(24 * 60, 'win')])).toMatch(/^Sep \d+ – (Sep|Oct|Nov) \d+$/);
    expect(periodLabel([])).toBe('–');
  });
});

describe('buildSummaryInput', () => {
  it('builds stats the worker accepts, without the username or game links', () => {
    const input = buildSummaryInput(games, 'blitz')!;
    expect(validateInput(input)).toBeNull();
    expect(input.overall).toMatchObject({ games: 30, wins: 20, losses: 10 });
    expect(input.openings.white[0]).toMatchObject({ name: 'Sicilian Defense', games: 15 });
    expect(input.engine).toBeUndefined();
    expect(JSON.stringify(input)).not.toContain('chess.com/game');
  });

  it('adds blunder rates from an engine review', () => {
    const engine: BlunderSummary = {
      games: 10,
      movesPlayed: 400,
      counts: { blunder: 12, mistake: 8, inaccuracy: 20 },
      blundersPerGame: 1.2,
      blundersByPhase: { opening: 1, middlegame: 6, endgame: 5 },
      movesByPhase: { opening: 100, middlegame: 200, endgame: 100 },
      blundersLowOnTime: 6,
      blundersByType: { 'allowed-mate': 1, 'hung-piece': 5, 'ignored-threat': 2, 'missed-mate': 0, 'missed-win': 2, other: 2 },
      trend: [],
      worst: [],
    };
    const input = buildSummaryInput(games, 'blitz', engine)!;
    expect(input.engine).toEqual({
      games: 10,
      blundersPerGame: 1.2,
      blunderRateByPhase: { opening: 0.01, middlegame: 0.03, endgame: 0.05 },
      blundersLowOnTimeShare: 0.5,
      blunderTypes: { hungPiece: 0.417, ignoredThreat: 0.167, missedWin: 0.167, missedMate: 0, allowedMate: 0.083, other: 0.167 },
    });
  });

  it('drops opening names the worker would reject instead of failing', () => {
    const odd = games.map((g) => ({ ...g, openingFamily: 'Weird {Opening}' }));
    const input = buildSummaryInput(odd, 'blitz')!;
    expect(input).not.toBeNull();
    expect(input.openings.white).toEqual([]);
  });

  it('returns null without games', () => {
    expect(buildSummaryInput([], 'all')).toBeNull();
  });
});
