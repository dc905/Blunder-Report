import { MAX_INPUT_BYTES, validateInput, type SummaryInput } from './input';
import { buildUserMessage, parseBullets, SYSTEM_PROMPT } from './prompt';

interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  ANTHROPIC_API_KEY: string; // secret, set with `wrangler secret put` (or by the deploy workflow)
  ALLOWED_ORIGINS: string;
  MODEL: string;
  PER_VISITOR: RateLimiter;
  GLOBAL: RateLimiter;
}

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';

function corsHeaders(origin: string | null, env: Env): Record<string, string> {
  const allowed = env.ALLOWED_ORIGINS.split(',').map((o) => o.trim());
  return origin && allowed.includes(origin)
    ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' }
    : {};
}

function json(body: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
}

export async function handle(request: Request, env: Env, fetchImpl: typeof fetch = fetch): Promise<Response> {
  const origin = request.headers.get('Origin');
  const cors = corsHeaders(origin, env);
  const url = new URL(request.url);

  if (url.pathname !== '/summary') return json({ error: 'Not found.' }, 404, cors);
  if (request.method === 'OPTIONS') return new Response(null, { status: cors['Access-Control-Allow-Origin'] ? 204 : 403, headers: cors });
  if (request.method !== 'POST') return json({ error: 'Use POST.' }, 405, cors);
  // Browsers on other sites can't use this worker's budget.
  if (!cors['Access-Control-Allow-Origin']) return json({ error: 'Origin not allowed.' }, 403, cors);

  const visitor = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const [perVisitor, global] = await Promise.all([env.PER_VISITOR.limit({ key: visitor }), env.GLOBAL.limit({ key: 'all' })]);
  if (!perVisitor.success || !global.success) return json({ error: 'Too many requests. Try again in a minute.' }, 429, cors);

  const raw = await request.text();
  if (raw.length > MAX_INPUT_BYTES) return json({ error: 'Request too large.' }, 413, cors);
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    return json({ error: 'Body must be JSON.' }, 400, cors);
  }
  const problem = validateInput(input);
  if (problem) return json({ error: problem }, 400, cors);

  const upstream = await fetchImpl(ANTHROPIC_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: env.MODEL,
      max_tokens: 400,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: buildUserMessage(input as SummaryInput) }],
    }),
  });
  if (!upstream.ok) {
    console.error('Anthropic API error', upstream.status, await upstream.text());
    return json({ error: 'The AI service is unavailable right now.' }, 502, cors);
  }
  const data = (await upstream.json()) as { content?: { type: string; text?: string }[] };
  const text = (data.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n');
  const bullets = parseBullets(text);
  if (bullets.length === 0) return json({ error: 'The AI returned an empty summary. Try again.' }, 502, cors);
  return json({ bullets }, 200, cors);
}

export default { fetch: (request: Request, env: Env) => handle(request, env) };
