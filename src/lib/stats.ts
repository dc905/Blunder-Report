import type { Color, Game, Score } from './types';

// Pure functions only: no fetching, no React. Everything here is unit-tested.

export function record(games: Game[]): Score {
  const wins = games.filter((g) => g.outcome === 'win').length;
  const losses = games.filter((g) => g.outcome === 'loss').length;
  const draws = games.length - wins - losses;
  return { games: games.length, wins, losses, draws, winRate: games.length ? wins / games.length : 0 };
}

// ---------- Openings ----------

export interface OpeningStat extends Score {
  family: string;
  color: Color;
}

/** Win/loss record per opening family for one color, most-played first. */
export function openingStats(games: Game[], color: Color, minGames = 1): OpeningStat[] {
  const groups = new Map<string, Game[]>();
  for (const g of games) {
    if (g.color !== color) continue;
    const list = groups.get(g.openingFamily) ?? [];
    list.push(g);
    groups.set(g.openingFamily, list);
  }
  return [...groups.entries()]
    .map(([family, list]) => ({ family, color, ...record(list) }))
    .filter((s) => s.games >= minGames)
    .sort((a, b) => b.games - a.games || b.winRate - a.winRate);
}

// ---------- Sessions & tilt ----------

/** Splits games (sorted oldest -> newest) into sessions: a gap longer than `gapMinutes` starts a new one. */
export function sessions(games: Game[], gapMinutes = 30): Game[][] {
  const result: Game[][] = [];
  for (const g of games) {
    const current = result[result.length - 1];
    const last = current?.[current.length - 1];
    if (last && g.endTime - last.endTime <= gapMinutes * 60) current.push(g);
    else result.push([g]);
  }
  return result;
}

export interface TiltReport {
  overall: Score;
  afterWin: Score; // next game in the same session after a win
  afterLoss: Score; // ... after exactly one loss
  afterTwoPlusLosses: Score; // ... after 2+ losses in a row
  bySessionPosition: Score[]; // index 0 = 1st game of a session, last bucket = that position or later
}

/** How results change depending on what just happened in the same session. */
export function tiltReport(games: Game[], gapMinutes = 30, positions = 6): TiltReport {
  const afterWin: Game[] = [];
  const afterLoss: Game[] = [];
  const afterTwoPlus: Game[] = [];
  const byPosition: Game[][] = Array.from({ length: positions }, () => []);

  for (const session of sessions(games, gapMinutes)) {
    let lossStreak = 0;
    session.forEach((g, i) => {
      byPosition[Math.min(i, positions - 1)].push(g);
      if (i > 0) {
        const prev = session[i - 1];
        if (prev.outcome === 'win') afterWin.push(g);
        else if (lossStreak === 1) afterLoss.push(g);
        else if (lossStreak >= 2) afterTwoPlus.push(g);
      }
      lossStreak = g.outcome === 'loss' ? lossStreak + 1 : 0;
    });
  }

  return {
    overall: record(games),
    afterWin: record(afterWin),
    afterLoss: record(afterLoss),
    afterTwoPlusLosses: record(afterTwoPlus),
    bySessionPosition: byPosition.map(record),
  };
}

// ---------- How games are lost ----------

export interface LossBreakdown {
  total: number;
  byReason: { reason: string; count: number; share: number }[];
}

export function lossBreakdown(games: Game[]): LossBreakdown {
  const losses = games.filter((g) => g.outcome === 'loss');
  const counts = new Map<string, number>();
  for (const g of losses) counts.set(g.endReason, (counts.get(g.endReason) ?? 0) + 1);
  const byReason = [...counts.entries()]
    .map(([reason, count]) => ({ reason, count, share: count / losses.length }))
    .sort((a, b) => b.count - a.count);
  return { total: losses.length, byReason };
}

// ---------- Plain-language insights ----------
// Rule-based for now; step 3 of the roadmap replaces/extends this with an LLM summary.

const pct = (x: number) => `${Math.round(x * 100)}%`;
const MIN_SAMPLE = 10;

export function insights(games: Game[]): string[] {
  if (games.length < MIN_SAMPLE) return ['Play a few more games (10+) for reliable insights.'];
  const out: string[] = [];
  const tilt = tiltReport(games);
  const base = tilt.overall.winRate;

  if (tilt.afterTwoPlusLosses.games >= MIN_SAMPLE && tilt.afterTwoPlusLosses.winRate <= base - 0.1) {
    out.push(
      `After 2+ losses in a row your win rate drops from ${pct(base)} to ${pct(tilt.afterTwoPlusLosses.winRate)}. ` +
        `Consider ending the session after two losses.`,
    );
  }
  if (tilt.afterWin.games >= MIN_SAMPLE && tilt.afterWin.winRate >= base + 0.1) {
    out.push(`You play better on momentum: ${pct(tilt.afterWin.winRate)} wins right after a win.`);
  }

  const timeouts = lossBreakdown(games).byReason.find((r) => r.reason === 'timeout');
  if (timeouts && timeouts.share >= 0.25) {
    out.push(`${pct(timeouts.share)} of your losses are on time. Try a time control with increment.`);
  }

  for (const color of ['white', 'black'] as const) {
    const stats = openingStats(games, color, MIN_SAMPLE);
    if (stats.length < 2) continue;
    const best = [...stats].sort((a, b) => b.winRate - a.winRate)[0];
    const worst = [...stats].sort((a, b) => a.winRate - b.winRate)[0];
    if (best.winRate - worst.winRate >= 0.15) {
      out.push(
        `As ${color}, you score best in games that reach the ${best.family} (${pct(best.winRate)} wins) ` +
          `and worst in the ${worst.family} (${pct(worst.winRate)}).`,
      );
    }
  }

  return out.length ? out : ['No strong patterns yet. Your results look consistent across sessions and openings.'];
}
