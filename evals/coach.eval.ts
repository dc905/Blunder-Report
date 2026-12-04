// Runs the AI coach on every eval case through the real worker code and Gemini, then grades it.
//   GEMINI_API_KEY=... npm run evals            (2 runs per case)
//   EVAL_RUNS=3 EVAL_MIN_SCORE=0.9 npm run evals
// Writes evals/results/latest.md (and the GitHub job summary in CI).
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { handle, type Env } from '../worker/src/index';
import { CASES } from './cases';
import { gradeAll, type EvalCase, type GradeResult } from './graders';

const KEY = process.env.GEMINI_API_KEY ?? '';
const RUNS = Number(process.env.EVAL_RUNS ?? 2);
const MIN_SCORE = Number(process.env.EVAL_MIN_SCORE ?? 0);
const MODEL = process.env.EVAL_MODEL ?? 'gemini-3.5-flash-lite';
const ORIGIN = 'https://dc905.github.io';

const env: Env = {
  GEMINI_API_KEY: KEY,
  ALLOWED_ORIGINS: ORIGIN,
  MODEL,
  PER_VISITOR: { limit: async () => ({ success: true }) },
  GLOBAL: { limit: async () => ({ success: true }) },
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function askCoach(c: EvalCase): Promise<string[]> {
  for (let attempt = 0; ; attempt++) {
    const res = await handle(
      new Request('https://eval.local/summary', { method: 'POST', headers: { Origin: ORIGIN }, body: JSON.stringify(c.input) }),
      env,
    );
    const body = (await res.json()) as { bullets?: string[]; error?: string };
    if (res.ok && body.bullets) return body.bullets;
    // Free-tier rate limits (429) and brief overloads (502 after the worker's own retry): back off and retry.
    if ((res.status === 429 || res.status === 502 || res.status === 503) && attempt < 4) {
      await sleep(15_000 * (attempt + 1));
      continue;
    }
    throw new Error(`${c.id}: ${res.status} ${body.error}`);
  }
}

interface Run {
  case: EvalCase;
  run: number;
  bullets: string[];
  grades: GradeResult[];
}

describe.skipIf(!KEY)(`AI coach evals (${MODEL}, ${RUNS} runs per case)`, () => {
  it('meets the minimum score', { timeout: 15 * 60_000 }, async () => {
    const runs: Run[] = [];
    for (const c of CASES) {
      for (let run = 1; run <= RUNS; run++) {
        const bullets = await askCoach(c);
        runs.push({ case: c, run, bullets, grades: gradeAll(bullets, c) });
        await sleep(4_000); // stay well under the free tier's per-minute limit
      }
    }

    const checks = runs.flatMap((r) => r.grades);
    const score = checks.filter((g) => g.pass).length / checks.length;
    const report = renderReport(runs, score);
    mkdirSync('evals/results', { recursive: true });
    writeFileSync('evals/results/latest.md', report);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
    console.log(report);

    expect(score).toBeGreaterThanOrEqual(MIN_SCORE);
  });
});

function renderReport(runs: Run[], score: number): string {
  const byCheck = new Map<string, { pass: number; total: number }>();
  for (const g of runs.flatMap((r) => r.grades)) {
    const s = byCheck.get(g.name) ?? { pass: 0, total: 0 };
    s.total++;
    if (g.pass) s.pass++;
    byCheck.set(g.name, s);
  }
  const lines = [
    `# AI coach evals`,
    ``,
    `Model **${MODEL}**, ${CASES.length} cases × ${RUNS} runs. Overall: **${Math.round(score * 100)}%** of checks passed.`,
    ``,
    `| Check | Passed |`,
    `|---|---|`,
    ...[...byCheck].map(([name, s]) => `| ${name} | ${s.pass}/${s.total} |`),
    ``,
    `## Failures`,
    ``,
  ];
  const failures = runs.filter((r) => r.grades.some((g) => !g.pass));
  if (failures.length === 0) lines.push('None.');
  for (const r of failures) {
    lines.push(`**${r.case.id}** (run ${r.run}): ${r.case.description}`);
    for (const g of r.grades.filter((g) => !g.pass)) lines.push(`- ❌ ${g.name}${g.detail ? `: ${g.detail}` : ''}`);
    lines.push('', '> ' + r.bullets.map((b) => `- ${b}`).join('\n> '), '');
  }
  return lines.join('\n') + '\n';
}
