import { describe, expect, it } from 'vitest';
import { explainBlunder } from './blunderTypes';
import { blunderTrend, topBlunderType, type GameReview } from './analysis';

describe('explainBlunder', () => {
  it('flags moving a knight where a pawn takes it', () => {
    const r = explainBlunder('4k3/8/8/3p4/8/2N5/8/4K3 w - - 0 1', 'Ne4', null);
    expect(r.type).toBe('hung-piece');
    expect(r.reason).toContain('dxe4');
  });

  it('leaves safe moves as "other"', () => {
    expect(explainBlunder('4k3/8/8/3p4/8/5N2/8/4K3 w - - 0 1', 'Nd2', null).type).toBe('other');
  });

  it('flags an ignored threat', () => {
    // White queen on d4 attacked by black knight on c6... knight attacks d4: yes (c6->d4).
    const r = explainBlunder('4k3/8/2n5/8/3Q4/8/7P/4K3 w - - 0 1', 'h3', null);
    expect(r.type).toBe('ignored-threat');
    expect(r.reason).toContain('queen on d4');
  });

  it('flags allowing mate in one (back rank)', () => {
    const r = explainBlunder('3r2k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', 'Ra2', null);
    expect(r.type).toBe('allowed-mate');
    expect(r.reason).toContain('Rd1#');
  });

  it('flags a missed mate in one', () => {
    const r = explainBlunder('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', 'h3', 'a1a8');
    expect(r.type).toBe('missed-mate');
    expect(r.reason).toBe('Ra8# was checkmate.');
  });

  it('flags missing a free piece', () => {
    const r = explainBlunder('4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1', 'Ke2', 'd1d5');
    expect(r.type).toBe('missed-win');
    expect(r.reason).toContain('Rxd5');
  });
});

describe('trend and top type', () => {
  const review = (endTime: number, blunders: number): GameReview => ({
    gameId: String(endTime),
    endTime,
    movesPlayed: 30,
    reviews: Array.from({ length: blunders }, (_, i) => ({
      gameId: String(endTime), ply: i, moveNumber: i, san: 'e4', kind: 'blunder' as const, drop: 0.5,
      phase: 'middlegame' as const, lowOnTime: false, clock: null, fenBefore: '', bestMove: null,
    })),
  });

  it('shows blunders dropping over time', () => {
    const reviews = [3, 3, 3, 2, 2, 2, 1, 1, 1].map((b, i) => review(1_700_000_000 + i * 86400, b));
    const t = blunderTrend(reviews);
    expect(t).toHaveLength(3);
    expect(t[0].blundersPerGame).toBe(3);
    expect(t[2].blundersPerGame).toBe(1);
  });

  it('needs at least 6 games', () => {
    expect(blunderTrend([review(1, 1)])).toEqual([]);
  });

  it('prefers a named type over "other"', () => {
    expect(
      topBlunderType({ blundersByType: { 'allowed-mate': 0, 'hung-piece': 2, 'ignored-threat': 1, 'missed-mate': 0, 'missed-win': 0, other: 9 } }),
    ).toBe('hung-piece');
  });
});
