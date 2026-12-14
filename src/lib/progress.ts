import { topBlunderType, type BlunderSummary } from './analysis';
import { BLUNDER_TYPE_HABITS, BLUNDER_TYPE_LABELS, type BlunderType } from './blunderTypes';
import type { Puzzle } from './puzzles';

// Every engine review leaves a small snapshot in the browser, so the next visit can say
// whether the player is actually blundering less, and what to focus on this week.

export interface ReviewSnapshot {
  at: number; // epoch ms of the review
  timeClass: string;
  games: number;
  blunders: number;
  blundersPerGame: number;
  byType: { [T in BlunderType]: number };
  lastGameEnd: number | null; // unix seconds of the newest game reviewed
}

const DAY = 24 * 60 * 60 * 1000;
const MAX_SNAPSHOTS = 60;

export function snapshotOf(summary: BlunderSummary, timeClass: string, lastGameEnd: number | null, now: number): ReviewSnapshot {
  return {
    at: now,
    timeClass,
    games: summary.games,
    blunders: summary.counts.blunder,
    blundersPerGame: summary.blundersPerGame,
    byType: { ...summary.blundersByType },
    lastGameEnd,
  };
}

/** Adds a snapshot. Reviewing the same time control twice on the same day keeps only the latest. */
export function addSnapshot(history: ReviewSnapshot[], snap: ReviewSnapshot): ReviewSnapshot[] {
  const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();
  const kept = history.filter((h) => !(h.timeClass === snap.timeClass && sameDay(h.at, snap.at)));
  return [...kept, snap].sort((a, b) => a.at - b.at).slice(-MAX_SNAPSHOTS);
}

export interface TypeChange {
  type: BlunderType;
  before: number; // per game
  after: number; // per game
}

export interface Progress {
  latest: ReviewSnapshot;
  baseline: ReviewSnapshot | null; // earliest review of the same time control at least a day older
  focus: BlunderType | null;
  focusHabit: string | null;
  changes: TypeChange[]; // per type, biggest movers first
  headline: string;
  milestones: string[];
}

const perGame = (s: ReviewSnapshot, t: BlunderType) => (s.games ? s.byType[t] / s.games : 0);
const fmt = (x: number) => x.toFixed(1);
const dateLabel = (ms: number) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export function progressFor(history: ReviewSnapshot[], timeClass: string, puzzles: Puzzle[] = []): Progress | null {
  const mine = history.filter((h) => h.timeClass === timeClass);
  if (!mine.length) return null;
  const latest = mine[mine.length - 1];
  const baseline = mine.find((h) => latest.at - h.at >= DAY && h !== latest) ?? null;

  const focus = latest.blunders ? topBlunderType({ blundersByType: latest.byType }) : null;
  const named = focus && focus !== 'other' ? focus : null;

  const types = Object.keys(latest.byType) as BlunderType[];
  const changes: TypeChange[] = baseline
    ? types
        .map((type) => ({ type, before: perGame(baseline, type), after: perGame(latest, type) }))
        .filter((c) => c.before > 0 || c.after > 0)
        .sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before))
    : [];

  let headline: string;
  if (!baseline) {
    headline = `First review saved (${fmt(latest.blundersPerGame)} blunders per game). Play some games and review again in a few days to see your progress.`;
  } else {
    const before = baseline.blundersPerGame;
    const after = latest.blundersPerGame;
    const since = dateLabel(baseline.at);
    if (before > 0 && after <= before * 0.85) {
      headline = `Down from ${fmt(before)} to ${fmt(after)} blunders per game since ${since} (${Math.round((1 - after / before) * 100)}% fewer). Keep it up.`;
    } else if (after >= before * 1.15 && after - before >= 0.2) {
      headline = `Up from ${fmt(before)} to ${fmt(after)} blunders per game since ${since}. Slow down and use your habit check every move.`;
    } else {
      headline = `About the same as ${since}: ${fmt(before)} → ${fmt(after)} blunders per game.`;
    }
  }

  const milestones: string[] = [];
  if (mine.length >= 3) milestones.push(`${mine.length} reviews done`);
  if (latest.games >= 3 && latest.byType['hung-piece'] === 0) milestones.push(`No hung pieces in your last ${latest.games} games`);
  if (latest.games >= 3 && latest.byType['allowed-mate'] === 0 && baseline && baseline.byType['allowed-mate'] > 0)
    milestones.push('No more walking into mate in one');
  const improvedTypes = changes.filter((c) => c.before > 0 && c.after <= c.before * 0.5 && c.type !== 'other');
  for (const c of improvedTypes.slice(0, 2)) milestones.push(`${BLUNDER_TYPE_LABELS[c.type]}: cut in half`);
  const solved = puzzles.reduce((n, p) => n + p.solved, 0);
  for (const goal of [100, 50, 25, 10]) {
    if (solved >= goal) {
      milestones.push(`${goal}+ puzzles solved from your own games`);
      break;
    }
  }
  const mastered = puzzles.filter((p) => p.box >= 3).length;
  if (mastered >= 5) milestones.push(`${mastered} of your old blunders mastered`);

  return {
    latest,
    baseline,
    focus: named,
    focusHabit: named ? BLUNDER_TYPE_HABITS[named] : null,
    changes,
    headline,
    milestones,
  };
}

// ---------- Saving in the browser ----------

const key = (username: string) => `blunder-report:progress:${username.toLowerCase()}`;

export function loadHistory(username: string, storage: Storage | undefined = globalThis.localStorage): ReviewSnapshot[] {
  try {
    const raw = storage?.getItem(key(username));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as ReviewSnapshot[]) : [];
  } catch {
    return [];
  }
}

export function saveHistory(username: string, history: ReviewSnapshot[], storage: Storage | undefined = globalThis.localStorage) {
  try {
    storage?.setItem(key(username), JSON.stringify(history));
  } catch {
    // Ignore: storage full or blocked.
  }
}
