import { describe, expect, it } from 'vitest';
import { normalizeGame, normalizeGames, openingFamily, openingName, toOutcome } from './normalize';
import type { ChessComGame } from './types';

function raw(overrides: Partial<ChessComGame> = {}): ChessComGame {
  return {
    url: 'https://www.chess.com/game/live/1',
    end_time: 1_700_000_000,
    time_class: 'blitz',
    time_control: '300',
    rated: true,
    rules: 'chess',
    eco: 'https://www.chess.com/openings/Sicilian-Defense-Najdorf-Variation-6.Be3',
    white: { username: 'Diego', rating: 1200, result: 'win' },
    black: { username: 'opponent', rating: 1180, result: 'resigned' },
    ...overrides,
  };
}

describe('toOutcome', () => {
  it('maps Chess.com result codes', () => {
    expect(toOutcome('win')).toBe('win');
    expect(toOutcome('agreed')).toBe('draw');
    expect(toOutcome('stalemate')).toBe('draw');
    expect(toOutcome('timevsinsufficient')).toBe('draw');
    expect(toOutcome('timeout')).toBe('loss');
    expect(toOutcome('abandoned')).toBe('loss');
  });
});

describe('opening names', () => {
  it('strips move notation from the ECO url', () => {
    expect(openingName('https://www.chess.com/openings/Sicilian-Defense-Najdorf-Variation-6.Be3')).toBe(
      'Sicilian Defense Najdorf Variation',
    );
    expect(openingName('https://www.chess.com/openings/Italian-Game-3...Bc5')).toBe('Italian Game');
    expect(openingName(undefined)).toBe('Unknown');
  });

  it('groups variations into families', () => {
    expect(openingFamily('Sicilian Defense Najdorf Variation')).toBe('Sicilian Defense');
    expect(openingFamily('Queens Pawn Opening Zukertort Variation')).toBe('Queens Pawn Opening');
    expect(openingFamily('Kings Gambit Accepted')).toBe('Kings Gambit');
    expect(openingFamily('Caro Kann')).toBe('Caro Kann');
    expect(openingFamily('Closed Sicilian Defense')).toBe('Sicilian Defense');
    expect(openingFamily('Open Ruy Lopez')).toBe('Ruy Lopez');
  });
});

describe('normalizeGame', () => {
  it('reads the game from the requested player side, case-insensitively', () => {
    const g = normalizeGame(raw(), 'diego')!;
    expect(g.color).toBe('white');
    expect(g.outcome).toBe('win');
    expect(g.myRating).toBe(1200);
    expect(g.opponentRating).toBe(1180);
    expect(g.endReason).toBe('resigned');
    expect(g.openingFamily).toBe('Sicilian Defense');
  });

  it('records how a loss happened', () => {
    const g = normalizeGame(
      raw({ white: { username: 'x', rating: 1, result: 'win' }, black: { username: 'Diego', rating: 1, result: 'timeout' } }),
      'Diego',
    )!;
    expect(g.color).toBe('black');
    expect(g.outcome).toBe('loss');
    expect(g.endReason).toBe('timeout');
  });

  it('returns null for games the player is not in', () => {
    expect(normalizeGame(raw(), 'someone-else')).toBeNull();
  });

  it('drops aborted games', () => {
    const aborted = raw({ white: { username: 'Diego', rating: 1, result: 'aborted' }, black: { username: 'x', rating: 1, result: 'win' } });
    expect(normalizeGames([aborted, raw()], 'Diego')).toHaveLength(1);
  });

  it('drops variants and sorts oldest first', () => {
    const games = normalizeGames(
      [raw({ url: 'b', end_time: 20 }), raw({ url: 'v', rules: 'chess960' }), raw({ url: 'a', end_time: 10 })],
      'Diego',
    );
    expect(games.map((g) => g.id)).toEqual(['a', 'b']);
  });
});
