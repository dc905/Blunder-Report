import { describe, expect, it } from 'vitest';
import { insights, lossBreakdown, openingStats, record, sessions, tiltReport } from './stats';
import type { Game, Outcome } from './types';

let nextId = 0;
function game(outcome: Outcome, endTime: number, overrides: Partial<Game> = {}): Game {
  return {
    id: String(nextId++),
    endTime,
    timeClass: 'blitz',
    rated: true,
    color: 'white',
    outcome,
    myRating: 1200,
    opponentRating: 1200,
    opening: 'Italian Game',
    openingFamily: 'Italian Game',
    endReason: outcome === 'draw' ? 'agreed' : 'resigned',
    pgn: null,
    timeControl: { base: 300, increment: 0 },
    ...overrides,
  };
}

/** Builds one session of games, 5 minutes apart, starting at `start`. */
function session(outcomes: Outcome[], start: number): Game[] {
  return outcomes.map((o, i) => game(o, start + i * 300));
}

const HOUR = 3600;

describe('record', () => {
  it('counts results and win rate', () => {
    expect(record([game('win', 1), game('loss', 2), game('draw', 3), game('win', 4)])).toEqual({
      games: 4,
      wins: 2,
      losses: 1,
      draws: 1,
      winRate: 0.5,
    });
  });

  it('handles no games', () => {
    expect(record([]).winRate).toBe(0);
  });
});

describe('sessions', () => {
  it('starts a new session after a long gap', () => {
    const games = [...session(['win', 'loss'], 0), ...session(['win'], 5 * HOUR)];
    expect(sessions(games).map((s) => s.length)).toEqual([2, 1]);
  });
});

describe('tiltReport', () => {
  it('separates games after a win, after one loss and after 2+ losses', () => {
    // W L L L W  -> after W: L ; after 1 loss: L ; after 2+ losses: L, W
    const report = tiltReport(session(['win', 'loss', 'loss', 'loss', 'win'], 0));
    expect(report.afterWin.games).toBe(1);
    expect(report.afterWin.losses).toBe(1);
    expect(report.afterLoss.games).toBe(1);
    expect(report.afterTwoPlusLosses.games).toBe(2);
    expect(report.afterTwoPlusLosses.wins).toBe(1);
  });

  it('does not carry streaks across sessions', () => {
    const games = [...session(['loss', 'loss'], 0), ...session(['win'], 5 * HOUR)];
    const report = tiltReport(games);
    expect(report.afterTwoPlusLosses.games).toBe(0);
    expect(report.bySessionPosition[0].games).toBe(2);
  });

  it('buckets late session games together', () => {
    const report = tiltReport(session(Array(9).fill('win'), 0), 30, 6);
    expect(report.bySessionPosition.map((p) => p.games)).toEqual([1, 1, 1, 1, 1, 4]);
  });
});

describe('openingStats', () => {
  it('groups by family for one color, most played first', () => {
    const games = [
      game('win', 1, { openingFamily: 'Italian Game' }),
      game('loss', 2, { openingFamily: 'Sicilian Defense' }),
      game('win', 3, { openingFamily: 'Sicilian Defense' }),
      game('win', 4, { openingFamily: 'French Defense', color: 'black' }),
    ];
    const stats = openingStats(games, 'white');
    expect(stats.map((s) => [s.family, s.games])).toEqual([
      ['Sicilian Defense', 2],
      ['Italian Game', 1],
    ]);
  });
});

describe('lossBreakdown', () => {
  it('shares how losses ended', () => {
    const b = lossBreakdown([
      game('loss', 1, { endReason: 'timeout' }),
      game('loss', 2, { endReason: 'timeout' }),
      game('loss', 3, { endReason: 'checkmated' }),
      game('win', 4),
    ]);
    expect(b.total).toBe(3);
    expect(b.byReason[0]).toEqual({ reason: 'timeout', count: 2, share: 2 / 3 });
  });
});

describe('insights', () => {
  it('asks for more games when the sample is small', () => {
    expect(insights([game('win', 1)])[0]).toMatch(/more games/);
  });

  it('flags tilt after losing streaks', () => {
    // Each session: three wins, then once two losses happen, the player keeps losing.
    const games: Game[] = [];
    for (let s = 0; s < 6; s++) games.push(...session(['win', 'win', 'win', 'loss', 'loss', 'loss', 'loss'], s * 10 * HOUR));
    const text = insights(games).join(' ');
    expect(text).toMatch(/After 2\+ losses in a row/);
  });

  it('flags time trouble', () => {
    const games = Array.from({ length: 12 }, (_, i) =>
      game(i % 2 ? 'win' : 'loss', i * 10 * HOUR, { endReason: i % 2 ? 'resigned' : 'timeout' }),
    );
    expect(insights(games).join(' ')).toMatch(/losses are on time/);
  });
});
