import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlayerNotFoundError } from './chesscom';
import { createShare, loadGames, loadShare, ServerError, shareUrl } from './server';
import type { SummaryInput } from '../../worker/src/input';

const BASE = 'https://api.example.test';
const rate = (games: number, winRate: number) => ({ games, winRate });
const DATA: SummaryInput = {
  timeClass: 'blitz',
  period: 'Sep 8 – Nov 30',
  overall: { games: 10, wins: 5, losses: 4, draws: 1, winRate: 0.5 },
  tilt: { afterWin: rate(4, 0.5), afterLoss: rate(3, 0.33), afterTwoPlusLosses: rate(1, 0), bySessionPosition: [rate(5, 0.6)] },
  openings: { white: [], black: [] },
  losses: [{ reason: 'timeout', share: 0.5 }],
};

function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => handler(url, init));
  vi.stubGlobal('fetch', fn);
  return fn;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => vi.unstubAllGlobals());

describe('loadGames', () => {
  it('uses the server when configured', async () => {
    const fetch = mockFetch(() => json({ games: [{ url: 'g1' }] }));
    const games = await loadGames('Diego C', 6, undefined, undefined, BASE);
    expect(games).toEqual([{ url: 'g1' }]);
    expect(fetch.mock.calls[0][0]).toBe(`${BASE}/api/players/Diego%20C/games?months=6`);
  });

  it('reports unknown players without falling back', async () => {
    const fetch = mockFetch(() => json({ error: 'nope' }, 404));
    await expect(loadGames('nobody', 3, undefined, undefined, BASE)).rejects.toBeInstanceOf(PlayerNotFoundError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('falls back to Chess.com directly when the server is down', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetch = mockFetch((url) => {
      if (url.startsWith(BASE)) return json({ error: 'down' }, 502);
      if (url.endsWith('/archives')) return json({ archives: ['https://api.chess.com/pub/player/diego/games/2026/11'] });
      return json({ games: [{ url: 'direct' }] });
    });
    const games = await loadGames('diego', 1, undefined, undefined, BASE);
    expect(games).toEqual([{ url: 'direct' }]);
    expect(fetch.mock.calls.map((c) => c[0])).toContain('https://api.chess.com/pub/player/diego/games/archives');
  });

  it('falls back when the server is too slow (e.g. waking up)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockFetch((url, init) => {
      if (url.startsWith(BASE))
        return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('timeout', 'TimeoutError'))));
      if (url.endsWith('/archives')) return json({ archives: ['https://api.chess.com/pub/player/diego/games/2026/11'] });
      return json({ games: [{ url: 'direct' }] });
    });
    const games = await loadGames('diego', 1, undefined, undefined, BASE, 20);
    expect(games).toEqual([{ url: 'direct' }]);
  });

  it('goes straight to Chess.com when no server is configured', async () => {
    const fetch = mockFetch((url) => (url.endsWith('/archives') ? json({ archives: [] }) : json({ games: [] })));
    await loadGames('diego', 1, undefined, undefined, '');
    expect(fetch.mock.calls[0][0]).toContain('api.chess.com');
  });
});

describe('sharing', () => {
  it('creates a share and builds its link', async () => {
    const fetch = mockFetch(() => json({ id: 'AbC123xyz0' }, 201));
    expect(await createShare('diego', DATA, BASE)).toBe('AbC123xyz0');
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(`${BASE}/api/reports`);
    expect(JSON.parse(init!.body as string)).toEqual({ username: 'diego', data: DATA });
    expect(shareUrl('AbC123xyz0', { origin: 'https://dc905.github.io', pathname: '/Blunder-Report/' })).toBe(
      'https://dc905.github.io/Blunder-Report/?report=AbC123xyz0',
    );
  });

  it('loads a valid shared report', async () => {
    mockFetch(() => json({ id: 'AbC123xyz0', username: 'diego', createdAt: '2026-12-04T05:00:00Z', data: DATA }));
    const report = await loadShare('AbC123xyz0', BASE);
    expect(report.data.overall.games).toBe(10);
  });

  it('refuses malformed or missing reports', async () => {
    mockFetch(() => json({ id: 'x', username: 'diego', createdAt: '', data: { overall: 'nope' } }));
    await expect(loadShare('x', BASE)).rejects.toBeInstanceOf(ServerError);
    mockFetch(() => json({ error: 'Report not found.' }, 404));
    await expect(loadShare('x', BASE)).rejects.toThrow(/invalid or was removed/);
  });
});
