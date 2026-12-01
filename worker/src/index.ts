import { MAX_INPUT_BYTES, validateInput, type SummaryInput } from './input';
import { buildUserMessage, parseBullets, SYSTEM_PROMPT } from './prompt';

interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

interface WorkersAI {
  run(model: string, input: unknown): Promise<unknown>;
}

export interface Env {
  AI: WorkersAI;
  ALLOWED_ORIGINS: string;
  MODEL: string;
  PER_VISITOR: RateLimiter;
  GLOBAL: RateLimiter;
}

/** Workers AI models answer as { response } or in the OpenAI style { choices: [{ message: { content } }] }. */
export function replyText(result: unknown): string {
  const r = result as { response?: unknown; choices?: { message?: { content?: unknown } }[] };
  if (typeof r?.response === 'string') return r.response;
  const content = r?.choices?.[0]?.message?.content;
  return typeof content === 'string' ? content : '';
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

export async function handle(request: Request, env: Env): Promise<Response> {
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

  let text: string;
  try {
    const result = await env.AI.run(env.MODEL, {
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: buildUserMessage(input as SummaryInput) },
      ],
      max_tokens: 400,
    });
    text = replyText(result);
  } catch (err) {
    // Includes running out of the free daily allowance, which resets at 00:00 UTC.
    console.error('Workers AI error', err);
    return json({ error: 'The AI coach is unavailable right now (it may have hit its daily free limit). Try again later.' }, 503, cors);
  }
  const bullets = parseBullets(text);
  if (bullets.length === 0) return json({ error: 'The AI returned an empty summary. Try again.' }, 502, cors);
  return json({ bullets }, 200, cors);
}

export default { fetch: (request: Request, env: Env) => handle(request, env) };
