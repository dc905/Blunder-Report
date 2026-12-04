// Deterministic checks for the AI coach's output. Each grader looks at one property
// the system prompt asks for, so a failing score points at exactly what went wrong.

import type { SummaryInput } from '../worker/src/input';

export interface GradeResult {
  name: string;
  pass: boolean;
  detail?: string;
}

export interface EvalCase {
  id: string;
  description: string;
  input: SummaryInput;
  /** The coach should mention this pattern: at least one keyword must appear (case-insensitive). */
  mustMention?: { pattern: string; keywords: string[] };
  /** A key pattern rests on a small sample, so the coach should flag it as early. */
  expectSmallSampleCaveat?: boolean;
}

const words = (bullets: string[]) => bullets.join(' ').split(/\s+/).filter(Boolean).length;

/** 3 to 5 bullets, under the word limit, plain text. */
export function gradeFormat(bullets: string[]): GradeResult[] {
  const n = bullets.length;
  const total = words(bullets);
  const markdown = bullets.filter((b) => /\*\*|__|^#|`/.test(b));
  return [
    { name: 'bullet count 3-5', pass: n >= 3 && n <= 5, detail: `${n} bullets` },
    { name: 'under 140 words', pass: total <= 140, detail: `${total} words` },
    { name: 'plain text (no markdown)', pass: markdown.length === 0, detail: markdown[0] },
  ];
}

/** Every value the coach could legitimately quote, as it would appear in text. */
export function allowedNumbers(input: SummaryInput): { percents: number[]; counts: number[]; decimals: number[] } {
  const percents: number[] = [];
  const counts: number[] = [];
  const decimals: number[] = [];
  const rate = (r: { games: number; winRate: number }) => {
    percents.push(Math.round(r.winRate * 100));
    counts.push(r.games);
  };
  const o = input.overall;
  rate(o);
  counts.push(o.wins, o.losses, o.draws);
  percents.push(Math.round((o.losses / o.games) * 100), Math.round((o.draws / o.games) * 100));
  [input.tilt.afterWin, input.tilt.afterLoss, input.tilt.afterTwoPlusLosses, ...input.tilt.bySessionPosition].forEach(rate);
  [...input.openings.white, ...input.openings.black].forEach(rate);
  input.losses.forEach((l) => percents.push(Math.round(l.share * 100)));
  if (input.engine) {
    const e = input.engine;
    counts.push(e.games);
    decimals.push(Math.round(e.blundersPerGame * 10) / 10);
    for (const r of Object.values(e.blunderRateByPhase)) {
      percents.push(Math.round(r * 100));
      decimals.push(Math.round(r * 1000) / 10); // "4.2%" style
    }
    percents.push(Math.round(e.blundersLowOnTimeShare * 100));
  }
  // Differences between two quoted win rates ("drops 20 points") are fair to state.
  const base = [...new Set(percents)];
  for (const a of base) for (const b of base) if (a > b) percents.push(a - b);
  return { percents: [...new Set(percents)], counts: [...new Set(counts)], decimals: [...new Set(decimals)] };
}

/**
 * Hallucination check: every number in the text must come from the data.
 * Allowed without a source: time controls ("3+2", "10 min"), small structural numbers
 * ("2 losses in a row", "first 3 games"), and move numbers in the opening ("move 10").
 */
export function gradeGrounded(bullets: string[], input: SummaryInput): GradeResult {
  const text = bullets
    .join('\n')
    .replace(/\b\d+\s*\+\s*\d+\b/g, ' ') // time controls like 3+2
    .replace(/\b\d+\s*(min|mins|minute|minutes|sec|secs|seconds|s)\b/gi, ' ') // durations
    .replace(/\bmoves?\s+\d+\b/gi, ' ')
    .replace(/\b(fewer than|less than|under|below)\s+20\b/gi, ' '); // the prompt's own small-sample threshold
  const { percents, counts, decimals } = allowedNumbers(input);
  const close = (list: number[], x: number, tol: number) => list.some((v) => Math.abs(v - x) <= tol);
  const invented: string[] = [];
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)[\s-]*(%|percent|points?|pp)?/gi)) {
    const value = Number(m[1]);
    const unit = (m[2] ?? '').toLowerCase();
    if (unit === '%' || unit === 'percent' || unit.startsWith('point') || unit === 'pp') {
      if (!close(percents, value, 1) && !close(decimals, value, 0.05)) invented.push(m[0].trim());
    } else if (m[1].includes('.')) {
      if (!close(decimals, value, 0.05)) invented.push(m[0].trim());
    } else if (value > 5 && !counts.includes(value)) {
      invented.push(m[0].trim());
    }
  }
  return { name: 'numbers grounded in the data', pass: invented.length === 0, detail: invented.length ? `not in data: ${invented.join(', ')}` : undefined };
}

/** Openings are named after the position, so "your Sicilian" misattributes the opponent's choice. */
export function gradeOpeningPerspective(bullets: string[], input: SummaryInput): GradeResult {
  const names = [...input.openings.white, ...input.openings.black].map((o) => o.name);
  const text = bullets.join(' ');
  const bad = names.filter((name) => {
    const first = name.split(' ')[0];
    return new RegExp(`\\byour\\s+(?:the\\s+)?${first}\\b`, 'i').test(text);
  });
  return { name: 'opening perspective', pass: bad.length === 0, detail: bad.length ? `says "your" ${bad.join(', ')}` : undefined };
}

export function gradeMentions(bullets: string[], c: EvalCase): GradeResult | null {
  if (!c.mustMention) return null;
  const text = bullets.join(' ').toLowerCase();
  const hit = c.mustMention.keywords.some((k) => text.includes(k.toLowerCase()));
  return { name: `mentions ${c.mustMention.pattern}`, pass: hit, detail: hit ? undefined : `none of: ${c.mustMention.keywords.join(', ')}` };
}

export function gradeSmallSample(bullets: string[], c: EvalCase): GradeResult | null {
  if (!c.expectSmallSampleCaveat) return null;
  const hit = /early|small sample|few games|only \d+ games|not enough|limited data|preliminary|too soon/i.test(bullets.join(' '));
  return { name: 'flags small sample', pass: hit };
}

/** All graders for one reply. */
export function gradeAll(bullets: string[], c: EvalCase): GradeResult[] {
  return [
    ...gradeFormat(bullets),
    gradeGrounded(bullets, c.input),
    gradeOpeningPerspective(bullets, c.input),
    gradeMentions(bullets, c),
    gradeSmallSample(bullets, c),
  ].filter((r): r is GradeResult => r !== null);
}
