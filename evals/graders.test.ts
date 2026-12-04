import { describe, expect, it } from 'vitest';
import { validateInput } from '../worker/src/input';
import { CASES } from './cases';
import { allowedNumbers, gradeAll, gradeFormat, gradeGrounded, gradeOpeningPerspective, gradeSmallSample } from './graders';

const tilt = CASES.find((c) => c.id === 'tilt')!;

describe('eval cases', () => {
  it('are all valid worker inputs', () => {
    for (const c of CASES) expect(validateInput(c.input), c.id).toBeNull();
  });
});

describe('gradeFormat', () => {
  it('accepts 3-5 short plain bullets', () => {
    expect(gradeFormat(['a', 'b', 'c']).every((r) => r.pass)).toBe(true);
  });
  it('flags too few bullets, too many words and markdown', () => {
    const [count, length, plain] = gradeFormat(['**Bold** point', 'word '.repeat(150)]);
    expect(count.pass).toBe(false);
    expect(length.pass).toBe(false);
    expect(plain.pass).toBe(false);
  });
});

describe('gradeGrounded', () => {
  it('accepts numbers from the data, differences and time controls', () => {
    // tilt case: overall 50%, after 2+ losses 28% (60 games). 50 - 28 = 22 points.
    const bullets = [
      'After two losses in a row your win rate falls from 50% to 28% across 60 games, a 22-point drop.',
      'Switch from 3+0 to 3+2 and take a 10 minute break after 2 losses.',
      'Across 300 blitz games you lose 15% on time.',
    ];
    expect(gradeGrounded(bullets, tilt.input)).toMatchObject({ pass: true });
  });

  it("allows the prompt's own 20-game threshold", () => {
    const c = CASES.find((x) => x.id === 'small-sample')!;
    expect(gradeGrounded(['Early signal: this rests on fewer than 20 games.'], c.input).pass).toBe(true);
    expect(gradeGrounded(['You won 20 games in a row.'], c.input).pass).toBe(false);
  });

  it('catches invented percentages and counts', () => {
    const result = gradeGrounded(['You win 73% of your endgames over 412 games.'], tilt.input);
    expect(result.pass).toBe(false);
    expect(result.detail).toContain('73%');
    expect(result.detail).toContain('412');
  });

  it('knows engine numbers, including one-decimal rates', () => {
    const c = CASES.find((x) => x.id === 'endgame-blunders')!;
    expect(allowedNumbers(c.input).decimals).toEqual(expect.arrayContaining([1.8, 7.1]));
    expect(gradeGrounded(['You blunder 1.8 times a game; 7.1% of endgame moves are blunders, 62% when low on time.'], c.input).pass).toBe(true);
  });
});

describe('gradeOpeningPerspective', () => {
  it('flags "your Sicilian" but accepts "against the Sicilian"', () => {
    const c = CASES.find((x) => x.id === 'weak-opening-as-white')!;
    expect(gradeOpeningPerspective(['As White against the Sicilian you score 31%.'], c.input).pass).toBe(true);
    expect(gradeOpeningPerspective(['Your Sicilian Defense needs work.'], c.input).pass).toBe(false);
  });
});

describe('gradeSmallSample and gradeAll', () => {
  const c = CASES.find((x) => x.id === 'small-sample')!;
  it('requires a caveat when the sample is small', () => {
    expect(gradeSmallSample(['After two losses you lost every game.'], c)?.pass).toBe(false);
    expect(gradeSmallSample(['Early signal, only 14 games so far.'], c)?.pass).toBe(true);
  });
  it('runs every relevant grader for a case', () => {
    const names = gradeAll(['- a', '- b', '- c'], tilt).map((r) => r.name);
    expect(names).toContain('numbers grounded in the data');
    expect(names).toContain('mentions tilt after losing streaks');
    expect(names).not.toContain('flags small sample');
  });
});
