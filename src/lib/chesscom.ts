import type { ChessComGame } from './types';

// Chess.com Published-Data API: public, read-only, no key needed.
const BASE = 'https://api.chess.com/pub';

export class PlayerNotFoundError extends Error {
  constructor(username: string) {
    super(`No Chess.com player called "${username}".`);
    this.name = 'PlayerNotFoundError';
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  // One retry on 429: the API asks clients to slow down rather than send parallel requests.
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, { signal });
    if (res.status === 429 && attempt === 0) {
      await sleep(1500);
      continue;
    }
    if (!res.ok) throw Object.assign(new Error(`Chess.com API error ${res.status}`), { status: res.status });
    return (await res.json()) as T;
  }
  throw new Error('Chess.com API is rate limiting requests, try again in a minute.');
}

/** Monthly archive URLs for a player, oldest first. */
export async function fetchArchives(username: string, signal?: AbortSignal): Promise<string[]> {
  try {
    const data = await getJson<{ archives: string[] }>(
      `${BASE}/player/${encodeURIComponent(username.toLowerCase())}/games/archives`,
      signal,
    );
    return data.archives;
  } catch (err) {
    if ((err as { status?: number }).status === 404) throw new PlayerNotFoundError(username);
    throw err;
  }
}

/**
 * Fetches the player's games from the last `months` monthly archives.
 * Requests run one after another (not in parallel), as the API's guidelines ask.
 */
export async function fetchRecentGames(
  username: string,
  months: number,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<ChessComGame[]> {
  const archives = (await fetchArchives(username, signal)).slice(-months);
  const games: ChessComGame[] = [];
  for (let i = 0; i < archives.length; i++) {
    onProgress?.(i, archives.length);
    const data = await getJson<{ games: ChessComGame[] }>(archives[i], signal);
    games.push(...data.games);
  }
  onProgress?.(archives.length, archives.length);
  return games;
}
