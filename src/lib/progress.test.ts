import { describe, expect, it } from 'vitest';
import { addSnapshot, loadHistory, progressFor, saveHistory, type ReviewSnapshot } from './progress';
import type { Puzzle } from './puzzles';

const DAY = 86_400_000;
const types = (o: Partial<ReviewSnapshot['byType']> = {}): ReviewSnapshot['byType'] => ({
  'allowed-mate': 0, 'hung-piece': 0, 'ignored-threat': 0, 'missed-mate': 0, 'missed-win': 0, other: 0, ...o,
});
const snap = (at: number, games: number, byType: ReviewSnapshot['byType'], timeClass = 'rapid'): ReviewSnapshot => {
  const blunders = Object.values(byType).reduce((a, b) => a + b, 0);
  return { at, timeClass, games, blunders, blundersPerGame: blunders / games, byType, lastGameEnd: null };
};

describe('progress', () => {
  const t0 = new Date('2026-12-01T12:00:00').getTime();

  it('needs a review first', () => {
    expect(progressFor([], 'rapid')).toBeNull();
  });

  it('sets a weekly focus from the first review', () => {
    const p = progressFor([snap(t0, 10, types({ 'hung-piece': 12, 'missed-win': 4, other: 20 }))], 'rapid')!;
    expect(p.baseline).toBeNull();
    expect(p.focus).toBe('hung-piece');
    expect(p.focusHabit).toContain('defended');
    expect(p.headline).toContain('First review saved');
  });

  it('shows improvement against the earliest older review', () => {
    const history = [
      snap(t0, 10, types({ 'hung-piece': 15, 'allowed-mate': 2, other: 3 })),
      snap(t0 + 7 * DAY, 10, types({ 'hung-piece': 5, 'ignored-threat': 3, other: 2 })),
    ];
    const p = progressFor(history, 'rapid')!;
    expect(p.headline).toMatch(/Down from 2\.0 to 1\.0/);
    expect(p.changes[0]).toEqual({ type: 'hung-piece', before: 1.5, after: 0.5 });
    expect(p.milestones).toContain('No more walking into mate in one');
    expect(p.milestones).toContain('Hung a piece: cut in half');
    expect(p.focus).toBe('hung-piece');
  });

  it('keeps time controls apart', () => {
    const history = [snap(t0, 10, types({ other: 5 }), 'blitz'), snap(t0 + DAY, 10, types({ 'missed-win': 2 }))];
    expect(progressFor(history, 'rapid')!.baseline).toBeNull();
  });

  it('counts solved puzzles as a milestone', () => {
    const puzzles = Array.from({ length: 3 }, () => ({ solved: 5, box: 3 }) as Puzzle);
    expect(progressFor([snap(t0, 5, types({ other: 1 }))], 'rapid', puzzles)!.milestones).toContain(
      '10+ puzzles solved from your own games',
    );
  });

  it('replaces a same-day review of the same time control', () => {
    const h = addSnapshot([snap(t0, 10, types())], snap(t0 + 1000, 25, types()));
    expect(h).toHaveLength(1);
    expect(h[0].games).toBe(25);
    expect(addSnapshot(h, snap(t0 + DAY, 10, types()))).toHaveLength(2);
  });

  it('saves and loads, and survives bad storage', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } as Storage;
    saveHistory('Diego', [snap(t0, 1, types())], storage);
    expect(loadHistory('diego', storage)).toHaveLength(1);
    store.set('blunder-report:progress:x', '{oops');
    expect(loadHistory('x', storage)).toEqual([]);
  });
});
