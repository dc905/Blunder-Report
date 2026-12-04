import { validateInput, type SummaryInput } from '../../worker/src/input';
import { fetchRecentGames, PlayerNotFoundError } from './chesscom';
import type { ChessComGame } from './types';

// URL of the Go API (server/), set at build time from the API_URL repository variable.
// Empty: the app talks to Chess.com directly and sharing is turned off.
export const API_URL = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/$/, '');

export class ServerError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ServerError';
  }
}

async function readError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return body.error ?? `Request failed (${res.status}).`;
}

/** Games from the server's MySQL cache: much faster on repeat visits, and gentler on Chess.com. */
export async function fetchGamesFromServer(username: string, months: number, signal?: AbortSignal, base = API_URL): Promise<ChessComGame[]> {
  const res = await fetch(`${base}/api/players/${encodeURIComponent(username)}/games?months=${months}`, { signal });
  if (res.status === 404) throw new PlayerNotFoundError(username);
  if (!res.ok) throw new ServerError(await readError(res), res.status);
  const body = (await res.json()) as { games: ChessComGame[] };
  return body.games;
}

/** Sends a request that wakes the server up (free hosting sleeps after 15 idle minutes). */
export function wakeServer(base = API_URL): void {
  if (base) fetch(`${base}/healthz`).catch(() => undefined);
}

/** How long to wait for the server before going to Chess.com directly. */
export const SERVER_TIMEOUT_MS = 8_000;

/**
 * Loads games through the server when one is configured, and falls back to Chess.com
 * directly if the server is down or still waking up, so the app keeps working either way.
 */
export async function loadGames(
  username: string,
  months: number,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
  base = API_URL,
  timeoutMs = SERVER_TIMEOUT_MS,
): Promise<ChessComGame[]> {
  if (base) {
    try {
      onProgress?.(0, 1);
      const timeout = AbortSignal.timeout(timeoutMs);
      const games = await fetchGamesFromServer(username, months, signal ? AbortSignal.any([signal, timeout]) : timeout, base);
      onProgress?.(1, 1);
      return games;
    } catch (err) {
      if (err instanceof PlayerNotFoundError || signal?.aborted) throw err;
      console.warn('Server unavailable, loading from Chess.com directly', err);
    }
  }
  return fetchRecentGames(username, months, onProgress, signal);
}

export interface SharedReport {
  id: string;
  username: string;
  createdAt: string;
  data: SummaryInput;
}

/** Saves a snapshot of the stats (never raw games) and returns its share ID. */
export async function createShare(username: string, data: SummaryInput, base = API_URL): Promise<string> {
  const res = await fetch(`${base}/api/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, data }),
  });
  if (!res.ok) throw new ServerError(await readError(res), res.status);
  return ((await res.json()) as { id: string }).id;
}

/** Loads a shared report, checking its shape before anything renders it. */
export async function loadShare(id: string, base = API_URL): Promise<SharedReport> {
  const res = await fetch(`${base}/api/reports/${encodeURIComponent(id)}`);
  if (!res.ok) throw new ServerError(res.status === 404 ? 'This report link is invalid or was removed.' : await readError(res), res.status);
  const report = (await res.json()) as SharedReport;
  if (validateInput(report.data) !== null) throw new ServerError('This report could not be read.', 422);
  return report;
}

export function shareUrl(id: string, location: Pick<Location, 'origin' | 'pathname'> = window.location): string {
  return `${location.origin}${location.pathname}?report=${encodeURIComponent(id)}`;
}
