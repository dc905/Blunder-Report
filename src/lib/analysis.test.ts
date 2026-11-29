import { describe, expect, it } from 'vitest';
import { SCHOLARS_MATE } from '../test/fixtures';
import {
  blunderInsights,
  classify,
  countMovesByPhase,
  isLowOnTime,
  moveDrop,
  phaseOf,
  reviewGame,
  summarize,
  winChances,
} from './analysis';
import type { EngineResult, Evaluator } from './engine';
import { parsePgn } from './pgn';

/** Fake engine that returns preset scores per position (side to move's view). */
function fakeEvaluator(scores: Map<string, number>): Evaluator {
  return {
    evaluate: async (fen: string): Promise<EngineResult> => ({ score: { cp: scores.get(fen) ?? 0 }, bestMove: 'a2a3' }),
    dispose: () => {},
  };
}

describe('winChances', () => {
  it('is 0 for a level position and saturates for big advantages', () => {
    expect(winChances({ cp: 0 })).toBe(0);
    expect(winChances({ cp: 300 })).toBeCloseTo(0.5, 1);
    expect(winChances({ cp: 5000 })).toBeCloseTo(winChances({ cp: 1000 }));
    expect(winChances({ mate: 4 })).toBe(1);
    expect(winChances({ mate: -2 })).toBe(-1);
    expect(winChances({ mate: 0 })).toBe(-1);
  });
});

describe('classify and moveDrop', () => {
  it('uses the drop in winning chances', () => {
    expect(classify(0.05)).toBeNull();
    expect(classify(0.12)).toBe('inaccuracy');
    expect(classify(0.25)).toBe('mistake');
    expect(classify(0.6)).toBe('blunder');
  });

  it('flips the opponent view after the move', () => {
    // Before: +0.2 for me. After my move the opponent (to move) has +0.3, so I'm at -0.3: I lost 0.5.
    expect(moveDrop(0.2, 0.3)).toBeCloseTo(0.5);
    // A good move never counts as negative.
    expect(moveDrop(0, -0.4)).toBe(0);
  });
});

describe('phaseOf and isLowOnTime', () => {
  it('splits opening, middlegame and endgame', () => {
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    expect(phaseOf(start, 5)).toBe('opening');
    expect(phaseOf(start, 20)).toBe('middlegame');
    expect(phaseOf('8/5pk1/6p1/8/3R4/6P1/5PK1/8 w - - 0 40', 40)).toBe('endgame');
  });

  it('flags low clocks relative to the time control', () => {
    expect(isLowOnTime(15, 180)).toBe(true); // 3 min game, 15s left
    expect(isLowOnTime(90, 180)).toBe(false);
    expect(isLowOnTime(25, 600)).toBe(true); // 10 min game: under 30s
    expect(isLowOnTime(45, 600)).toBe(false);
    expect(isLowOnTime(8, 60)).toBe(true);
    expect(isLowOnTime(null, 300)).toBe(false);
    expect(isLowOnTime(5, null)).toBe(false); // daily games
  });
});

describe('reviewGame', () => {
  const plies = parsePgn(SCHOLARS_MATE);
  const game = { id: 'g1', pgn: SCHOLARS_MATE, timeControl: { base: 300, increment: 2 } };

  it("flags black's losing move 3...Nf6 when playing black", async () => {
    // Position before 3...Nf6: black to move, roughly equal. After it, white to move has mate in 1.
    const scores = new Map<string, number>([[plies[5].fenBefore, 0]]);
    const evaluator: Evaluator = {
      evaluate: async (fen) =>
        fen === plies[5].fenAfter ? { score: { mate: 1 }, bestMove: 'h5f7' } : { score: { cp: scores.get(fen) ?? 0 }, bestMove: 'd8e7' },
      dispose: () => {},
    };
    const review = await reviewGame({ ...game, color: 'black' }, evaluator);
    expect(review.movesPlayed).toBe(3);
    expect(review.reviews).toHaveLength(1);
    expect(review.reviews[0]).toMatchObject({ san: 'Nf6', kind: 'blunder', moveNumber: 3, phase: 'opening', lowOnTime: false });
    expect(review.reviews[0].bestMove).toBe('d8e7');
  });

  it('does not call the engine on the final checkmate position', async () => {
    const seen: string[] = [];
    const evaluator: Evaluator = {
      evaluate: async (fen) => {
        seen.push(fen);
        return { score: { cp: 0 }, bestMove: null };
      },
      dispose: () => {},
    };
    await reviewGame({ ...game, color: 'white' }, evaluator);
    expect(seen).toHaveLength(plies.length); // 8 positions, the mated one is scored without the engine
    expect(seen).not.toContain(plies[6].fenAfter);
  });

  it('returns nothing for games without a PGN', async () => {
    const review = await reviewGame({ ...game, pgn: null, color: 'white' }, fakeEvaluator(new Map()));
    expect(review).toEqual({ gameId: 'g1', movesPlayed: 0, reviews: [] });
  });
});

describe('summarize and insights', () => {
  const blunder = (phase: 'opening' | 'middlegame' | 'endgame', lowOnTime: boolean, drop = 0.6) => ({
    gameId: 'g',
    ply: 1,
    moveNumber: 20,
    san: 'Qxb7',
    kind: 'blunder' as const,
    drop,
    phase,
    lowOnTime,
    clock: 5,
    fenBefore: '',
    bestMove: null,
  });

  it('counts blunders by phase and time pressure', () => {
    const s = summarize(
      [
        { gameId: 'a', movesPlayed: 40, reviews: [blunder('endgame', true, 0.9), blunder('middlegame', false)] },
        { gameId: 'b', movesPlayed: 40, reviews: [blunder('endgame', true)] },
      ],
      { opening: 20, middlegame: 30, endgame: 30 },
    );
    expect(s.counts.blunder).toBe(3);
    expect(s.blundersPerGame).toBe(1.5);
    expect(s.blundersByPhase).toEqual({ opening: 0, middlegame: 1, endgame: 2 });
    expect(s.blundersLowOnTime).toBe(2);
    expect(s.worst[0].drop).toBe(0.9);

    const text = blunderInsights(s).join(' ');
    expect(text).toMatch(/1\.5 blunders per game/);
    expect(text).toMatch(/endgame is the weak spot/);
    expect(text).toMatch(/67% of your blunders happen when you're low on time/);
  });

  it('counts own moves per phase', () => {
    expect(countMovesByPhase([{ pgn: SCHOLARS_MATE, color: 'white' }])).toEqual({ opening: 4, middlegame: 0, endgame: 0 });
  });
});
