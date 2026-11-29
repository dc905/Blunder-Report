// Talks to Stockfish over UCI. The engine runs in a Web Worker so analysis never freezes the page.

/** Engine score from the point of view of the side to move. */
export type EngineScore = { cp: number } | { mate: number };

export interface EngineResult {
  score: EngineScore;
  bestMove: string | null; // UCI, e.g. "e2e4"; null when the game is already over
}

/** Anything that can evaluate a position. Stockfish in the browser; a fake in tests. */
export interface Evaluator {
  evaluate(fen: string): Promise<EngineResult>;
  dispose(): void;
}

/** Reads the score out of a UCI "info" line, e.g. "info depth 12 ... score cp -34 ... pv e7e5". */
export function parseInfoScore(line: string): EngineScore | null {
  const m = /\bscore (cp|mate) (-?\d+)/.exec(line);
  if (!m) return null;
  // Skip bound-only scores from aspiration windows; the next line has the exact value.
  if (/\b(lowerbound|upperbound)\b/.test(line)) return null;
  const value = Number(m[2]);
  return m[1] === 'cp' ? { cp: value } : { mate: value };
}

/** "bestmove e2e4 ponder e7e5" -> "e2e4"; "bestmove (none)" -> null */
export function parseBestMove(line: string): string | null {
  const m = /^bestmove (\S+)/.exec(line);
  return m && m[1] !== '(none)' ? m[1] : null;
}

/** Stockfish (WASM) running in a Web Worker. Requests are queued and handled one at a time. */
export class StockfishEvaluator implements Evaluator {
  private worker: Worker;
  private ready: Promise<void>;
  private queue: Promise<unknown> = Promise.resolve();
  private listener: ((line: string) => void) | null = null;
  private failed: Promise<never>;

  constructor(engineUrl: string, private depth = 10) {
    this.worker = new Worker(engineUrl);
    this.worker.onmessage = (e: MessageEvent) => this.listener?.(String(e.data));
    // If the engine file can't load, fail fast instead of waiting forever.
    this.failed = new Promise<never>((_, reject) => {
      this.worker.onerror = () => reject(new Error('The chess engine failed to load.'));
    });
    this.failed.catch(() => undefined);
    this.ready = this.waitFor('uciok', 'uci').then(() => this.waitFor('readyok', 'isready'));
  }

  private send(cmd: string) {
    this.worker.postMessage(cmd);
  }

  private waitFor(token: string, cmd: string): Promise<void> {
    return new Promise((resolve) => {
      this.listener = (line) => {
        if (line.startsWith(token)) resolve();
      };
      this.send(cmd);
    });
  }

  evaluate(fen: string): Promise<EngineResult> {
    const job = this.queue.then(async () => {
      await this.ready;
      return new Promise<EngineResult>((resolve) => {
        let score: EngineScore = { cp: 0 };
        this.listener = (line) => {
          if (line.startsWith('info')) score = parseInfoScore(line) ?? score;
          else if (line.startsWith('bestmove')) resolve({ score, bestMove: parseBestMove(line) });
        };
        this.send(`position fen ${fen}`);
        this.send(`go depth ${this.depth}`);
      });
    });
    this.queue = job.catch(() => undefined);
    return Promise.race([job, this.failed]);
  }

  dispose() {
    this.worker.terminate();
  }
}

/** URL of the engine script copied into public/stockfish by scripts/copy-stockfish.mjs. */
export const STOCKFISH_URL = `${import.meta.env.BASE_URL}stockfish/stockfish-19-lite-single.js`;
