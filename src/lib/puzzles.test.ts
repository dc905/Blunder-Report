import { describe, expect, it } from 'vitest';
import type { GameReview, MoveReview } from './analysis';
import {
  duePuzzles,
  INTERVALS,
  loadPuzzles,
  mergePuzzles,
  puzzlesFromReviews,
  RETRY_DELAY,
  savePuzzles,
  schedule,
  type Puzzle,
} from './puzzles';

const NOW = 1_800_000_000_000;
const FEN_BLACK_TO_MOVE = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3';

function move(overrides: Partial<MoveReview>): MoveReview {
  return {
    gameId: 'https://chess.com/game/1',
    ply: 5,
    moveNumber: 3,
    san: 'Nf6',
    kind: 'blunder',
    drop: 0.9,
    phase: 'opening',
    lowOnTime: false,
    clock: 200,
    fenBefore: FEN_BLACK_TO_MOVE,
    bestMove: 'd8e7',
    ...overrides,
  };
}

const review = (moves: MoveReview[]): GameReview => ({ gameId: 'g', movesPlayed: 30, reviews: moves });

describe('puzzlesFromReviews', () => {
  it('keeps blunders and mistakes that have a better move', () => {
    const puzzles = puzzlesFromReviews(
      [review([move({}), move({ ply: 9, kind: 'inaccuracy' }), move({ ply: 11, bestMove: null }), move({ ply: 13, kind: 'mistake' })])],
      NOW,
    );
    expect(puzzles.map((p) => p.id)).toEqual(['https://chess.com/game/1#5', 'https://chess.com/game/1#13']);
    expect(puzzles[0]).toMatchObject({ color: 'black', solution: 'd8e7', played: 'Nf6', box: 0, due: NOW });
  });
});

describe('mergePuzzles', () => {
  it('keeps progress on puzzles already known', () => {
    const [p] = puzzlesFromReviews([review([move({})])], NOW);
    const practiced = schedule(p, true, NOW);
    const merged = mergePuzzles([practiced], puzzlesFromReviews([review([move({}), move({ ply: 7 })])], NOW + 1));
    expect(merged).toHaveLength(2);
    expect(merged[0]).toBe(practiced);
  });
});

describe('schedule', () => {
  const [p] = puzzlesFromReviews([review([move({})])], NOW);

  it('pushes a solved puzzle further out each time', () => {
    const once = schedule(p, true, NOW);
    expect(once.box).toBe(1);
    expect(once.due).toBe(NOW + INTERVALS[1]);
    const twice = schedule(once, true, once.due);
    expect(twice.box).toBe(2);
    expect(twice.due).toBe(once.due + INTERVALS[2]);
    expect(twice).toMatchObject({ attempts: 2, solved: 2 });
  });

  it('brings a missed puzzle back soon, at box 1', () => {
    const missed = schedule({ ...p, box: 4 }, false, NOW);
    expect(missed.box).toBe(1);
    expect(missed.due).toBe(NOW + RETRY_DELAY);
    expect(missed.solved).toBe(0);
  });

  it('caps at the last box', () => {
    expect(schedule({ ...p, box: INTERVALS.length - 1 }, true, NOW).box).toBe(INTERVALS.length - 1);
  });
});

describe('duePuzzles', () => {
  it('returns due puzzles, blunders first', () => {
    const base = puzzlesFromReviews([review([move({ ply: 1, kind: 'mistake' }), move({ ply: 3 }), move({ ply: 5 })])], NOW);
    const later = { ...base[2], due: NOW + 1000 };
    const due = duePuzzles([base[0], base[1], later], NOW);
    expect(due.map((p) => p.kind)).toEqual(['blunder', 'mistake']);
  });
});

describe('storage', () => {
  function memoryStorage(): Storage {
    const data = new Map<string, string>();
    return {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      removeItem: (k) => void data.delete(k),
      clear: () => data.clear(),
      key: () => null,
      get length() {
        return data.size;
      },
    };
  }

  it('saves per username, case-insensitively', () => {
    const storage = memoryStorage();
    const puzzles: Puzzle[] = puzzlesFromReviews([review([move({})])], NOW);
    savePuzzles('DiegoC', puzzles, storage);
    expect(loadPuzzles('diegoc', storage)).toEqual(puzzles);
    expect(loadPuzzles('someone', storage)).toEqual([]);
  });

  it('survives broken or missing storage', () => {
    const broken = { getItem: () => '{not json' } as unknown as Storage;
    expect(loadPuzzles('x', broken)).toEqual([]);
    expect(loadPuzzles('x', undefined)).toEqual([]);
    expect(() => savePuzzles('x', [], { setItem: () => { throw new Error('full'); } } as unknown as Storage)).not.toThrow();
  });
});

describe('focus by blunder type', () => {
  const base = { gameId: 'g', fen: '', solution: 'e2e4', played: 'e4', moveNumber: 1, color: 'white' as const, kind: 'blunder' as const, box: 0, due: 0, attempts: 0, solved: 0 };
  it('filters due puzzles by type and counts them', async () => {
    const { duePuzzles, countByType, mergePuzzles } = await import('./puzzles');
    const ps = [
      { ...base, id: 'a', type: 'hung-piece' as const },
      { ...base, id: 'b', type: 'missed-win' as const },
      { ...base, id: 'c' },
    ];
    expect(duePuzzles(ps, 1, 'hung-piece').map((p) => p.id)).toEqual(['a']);
    expect(duePuzzles(ps, 1).length).toBe(3);
    expect(countByType(ps)).toEqual({ 'hung-piece': 1, 'missed-win': 1 });
    const merged = mergePuzzles([{ ...base, id: 'c', box: 3 }], [{ ...base, id: 'c', type: 'other' as const, reason: 'r' }]);
    expect(merged[0]).toMatchObject({ box: 3, type: 'other', reason: 'r' });
  });
});
