import type { SummaryInput } from './input';

export const SYSTEM_PROMPT = `You are a friendly, direct chess coach writing for a club player who uses Blunder Report.
You get their statistics as JSON. Write 3 to 5 short bullet points about what matters most for improving.

Rules:
- Use only numbers that appear in the data. Never invent stats, ratings, games or openings.
- Win rates are fractions in the data (0.47); write them as percentages (47%).
- Each bullet names one pattern and one concrete thing to do about it.
- If a pattern rests on fewer than 20 games, say it's an early signal.
- Openings are named after the position reached, which can be the opponent's choice: "as White against the Sicilian", not "your Sicilian".
- "tilt" compares results right after a win, after one loss and after two or more losses in a row within the same session.
- Plain text only: each bullet starts with "- ". No headings, no bold, no intro or sign-off. Under 140 words in total.`;

/** The user message: the stats, plus a one-line reminder of what to do with them. */
export function buildUserMessage(input: SummaryInput): string {
  return `Here are my stats (${input.timeClass === 'all' ? 'all time controls' : input.timeClass}, ${input.period}):\n\n${JSON.stringify(
    input,
  )}\n\nWrite my coaching summary.`;
}

/** Keeps only well-formed bullet lines from the model's reply. */
export function parseBullets(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('- '))
    .map((line) => line.slice(2).trim())
    .filter(Boolean)
    .slice(0, 6);
}
