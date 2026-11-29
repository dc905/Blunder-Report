import { describe, expect, it } from 'vitest';
import { parseBestMove, parseInfoScore } from './engine';

describe('UCI parsing', () => {
  it('reads centipawn and mate scores', () => {
    expect(parseInfoScore('info depth 12 seldepth 18 multipv 1 score cp -34 nodes 1000 pv e7e5')).toEqual({ cp: -34 });
    expect(parseInfoScore('info depth 9 score mate 3 pv h5f7')).toEqual({ mate: 3 });
    expect(parseInfoScore('info depth 9 score mate -2 pv a1a2')).toEqual({ mate: -2 });
  });

  it('skips lines without an exact score', () => {
    expect(parseInfoScore('info string NNUE evaluation using nn.nnue')).toBeNull();
    expect(parseInfoScore('info depth 10 score cp 50 lowerbound nodes 10')).toBeNull();
  });

  it('reads the best move', () => {
    expect(parseBestMove('bestmove e2e4 ponder e7e5')).toBe('e2e4');
    expect(parseBestMove('bestmove (none)')).toBeNull();
  });
});
