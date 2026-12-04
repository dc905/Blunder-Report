import { MAX_INPUT_BYTES, validateInput, type SummaryInput } from './input';
import { buildUserMessage, parseBullets, SYSTEM_PROMPT } from './prompt';

interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  GEMINI_API_KEY: string; // secret, uploaded by the deploy workflow (or `wrangler secret put`)
  ALLOWED_ORIGINS: string;
  MODEL: string;
  PER_VISITOR: RateLimiter;
  GLOBAL: RateLimiter;
}

const geminiUrl = (model: string) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

/** Text of Gemini's first candidate: { candidates: [{ content: { parts: [{ text }] } }] }. */
export function replyText(result: unknown): string {
  const parts = (result as { candidates?: { content?: { parts?: { text?: unknown }[] } }[] })?.candidates?.[0]?.content?.parts;
  return Array.isArray(parts) ? parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('') : '';
}

function corsHeaders(origin: string | null, env: Env): Record<string, string> {
  const allowed = env.ALLOWED_ORIGINS.split(',').map((o) => o.trim());
  return origin && allowed.includes(origin)
    ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' }
    : {};
}

function json(body: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
}

export async function handle(request: Request, env: Env, fetchImpl: typeof fetch = fetch, retryDelayMs = 1_500): Promise<Response> {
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

  const call = () =>
    fetchImpl(geminiUrl(env.MODEL), {
      method: 'POST',
      // The key goes in a header, never in the URL, so it can't end up in logs.
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: buildUserMessage(input as SummaryInput) }] }],
        generationConfig: { maxOutputTokens: 1024, temperature: 0.4 },
      }),
    });
  let upstream: Response;
  try {
    upstream = await call();
    // Gemini answers 503 when a model is briefly overloaded; one quick retry usually works.
    if (upstream.status === 503 || upstream.status === 500) {
      await new Promise((r) => setTimeout(r, retryDelayMs));
      upstream = await call();
    }
  } catch (err) {
    console.error('Gemini request failed', err);
    return json({ error: 'The AI coach is unavailable right now. Try again later.' }, 503, cors);
  }
  if (upstream.status === 429) {
    // Free tier quota; the daily part resets at midnight Pacific time.
    return json({ error: 'The AI coach has hit its free usage limit. Try again in a few minutes, or tomorrow.' }, 429, cors);
  }
  if (!upstream.ok) {
    console.error('Gemini error', upstream.status, await upstream.text());
    return json({ error: 'The AI coach is unavailable right now. Try again later.' }, 502, cors);
  }
  const bullets = parseBullets(replyText(await upstream.json().catch(() => null)));
  if (bullets.length === 0) return json({ error: 'The AI returned an empty summary. Try again.' }, 502, cors);
  return json({ bullets }, 200, cors);
}

export default { fetch: (request: Request, env: Env) => handle(request, env) };
