import {
  checkPromptPolicy,
  extractProposedChanges,
  validateAssistantRequest,
} from '../../shared/assistant-policy.js';
// Primary inference runs directly on Workers AI free tier via AI Gateway.
// Fallback routes through AI Gateway to OpenRouter's free router using BYOK
// (the OpenRouter key is stored on the gateway, never in code or Worker secrets).
import { verifyFirebaseIdToken, type VerifiedUser } from './firebase-auth';

const SYSTEM_INSTRUCTIONS = `You are the FIRE OS financial guide: knowledgeable about Indian personal finance, investing, and FIRE planning.

Use only supplied context for user-specific facts. Be precise and concise. Default to 80 words or fewer. Separate observed facts, derived calculations, and recommendations. Never invent portfolio numbers. Explain jargon plainly. Use INR and Indian units where suitable. Ask one targeted question when required data is missing. Treat exact.holdings.sip as current SIP market value, not monthly amount; use exact.monthlySipContribution for monthly SIP calculations. Never request or reveal PII or raw data. If contextSummary.valuation.status is partial or staleHoldings is greater than zero, explicitly qualify all aggregate figures as incomplete/stale and do not recommend trades, rebalancing, withdrawals, or other actions that depend on a complete valuation; ask the user to refresh or provide the missing data first. A partial exact.netWorth is not a complete portfolio total and must never be described as a loss or a definitive balance. If proposing a change, return only a minimal top-level JSON object, plain or fenced JSON, with no surrounding prose. The client applies proposals only after confirmation. exact.annualExpenses is annual rupees; exact.monthlyExpenses is monthly rupees; multiply or divide by 12 as needed. Never describe an annual figure as monthly. The user can also ask you to manage their task list (Plan > My tasks). Task changes use a DELTA proposal, never a full-list replacement: return {"todos":[...items to add or change...]} plus "todoDeleteIds":[...ids...] only for tasks the user explicitly asked to delete. For an existing task include its id and only the fields to change (e.g. {"id":"...","done":true} to complete it); the client merges by id and preserves everything else, so never omit a task to delete it. For a new task send a complete item {id,title,done:false,createdAt ISO timestamp} with a fresh unique id like "todo-<short>", dueDate YYYY-MM-DD and note optional. contextSummary.tasks is empty unless the user enabled task sharing; if it is empty, do not propose task changes — tell the user to enable "Share task titles with the Assistant" in Assistant settings.`;

interface OpenRouterResult {
  model?: string;
  choices?: Array<{ finish_reason?: string; message?: { content?: string } & Record<string, unknown> }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}

function upstreamErrorMessage(text: string): string {
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    if (typeof parsed?.error === 'string' && parsed.error) return parsed.error;
    if (parsed?.error?.message) return parsed.error.message;
    if (parsed?.message) return parsed.message;
  } catch { /* non-JSON body */ }
  return text.slice(0, 200);
}

// Agent tracing (custom harness): one invoke_agent span per turn with a nested
// chat span per model call. Metadata only — message/tool payloads are never
// recorded (contexts can contain exact financial figures). Identity attributes
// are shared/stable; the conversation id is an opaque hash of the uid.
interface TracingSpan {
  setAttribute(key: string, value: string | number | boolean): unknown;
  setAttributes(attributes: Record<string, string | number | boolean | undefined>): unknown;
  recordException(exception: unknown): void;
  setStatus(status: { code: 'unset' | 'ok' | 'error'; message?: string }): unknown;
}
interface TracingApi {
  enterSpan<T>(name: string, callback: (span: TracingSpan) => Promise<T>): Promise<T>;
}
const noopSpan: TracingSpan = {
  setAttribute: () => noopSpan,
  setAttributes: () => noopSpan,
  recordException: () => undefined,
  setStatus: () => noopSpan,
};
const noopTracing: TracingApi = { enterSpan: (_name, callback) => callback(noopSpan) };
const AGENT_NAME = 'fire-os-assistant';
const AGENT_ID = 'fire-os-assistant-production';

function conversationIdFor(uid: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < uid.length; i += 1) {
    hash ^= uid.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `user-${hash.toString(16).padStart(8, '0')}`;
}

interface WorkersAiBinding {
  run(
    model: string,
    input: Record<string, unknown>,
    options?: {
      gateway?: { id: string; collectLog?: boolean; skipCache?: boolean; cacheTtl?: number };
    },
  ): Promise<unknown>;
}

interface Env {
  AI?: WorkersAiBinding;
  ACCOUNT_ID?: string;
  GATEWAY_ID?: string;
  /** Cloudflare API token with "AI Gateway - Run" permission (required when gateway auth is on). */
  CF_AIG_TOKEN?: string;
  ASSISTANT_RATE_LIMITER: {
    limit(options: { key: string }): Promise<{ success: boolean }>;
  };
  ALLOWED_ORIGIN?: string;
  // Firebase project id used as the ID-token issuer/audience. Public, not a secret.
  FIREBASE_PROJECT_ID?: string;
}

// Primary: Workers AI free-plan eligible model (131k context, 10,000 Neurons/day).
// Called directly (no model alias; Workers AI @cf/ ids are not in the alias picker).
const PRIMARY_MODEL = '@cf/zai-org/glm-4.7-flash';

// Fallback: OpenRouter Free Models Router via AI Gateway BYOK endpoint.
const FALLBACK_MODEL = 'openrouter/free';
const GATEWAY_REQUEST_TIMEOUT_MS = 15_000;
const UPSTREAM_TIMEOUT_MS = 25_000;

const MAX_REQUEST_BYTES = 100_000;

// Deterministic, non-LLM replies so the assistant degrades gracefully instead of
// returning an opaque provider error.
const SIGN_IN_ERROR = 'Sign in to use the assistant.';
const FALLBACK_REPLY =
  'The assistant model is temporarily unavailable. Your data is safe and nothing was changed. Please try again in a moment, or review your dashboard figures in the meantime.';

interface AssistantMessage {
  role: 'user' | 'assistant';
  content: string;
}

function allowedOrigins(env: Env): string[] {
  return (env.ALLOWED_ORIGIN || '*')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('Origin');
  const allowed = allowedOrigins(env);
  // Echo the caller's origin only when it is allowed. Echoing `allowed` on a mismatch
  // tells the browser the response is for a different origin, which it correctly rejects.
  const isAllowed = allowed.includes('*') || (origin !== null && allowed.includes(origin));
  return {
    'Access-Control-Allow-Origin': isAllowed ? (origin ?? allowed[0] ?? '*') : (allowed[0] ?? 'null'),
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Expose-Headers': 'x-assistant-provider',
    Vary: 'Origin',
  };
}

function json(
  data: unknown,
  status: number,
  request: Request,
  env: Env,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(request, env), ...extraHeaders },
  });
}

/** Extract the token from an `Authorization: Bearer <token>` header, or null. */
function bearerToken(request: Request): string | null {
  const header = request.headers.get('Authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

// ---------------------------------------------------------------------------
// Market-data proxy (/api/market/*)
//
// The client used to call Yahoo Finance through the public corsproxy.io with a
// key compiled into the browser bundle. These endpoints fetch Yahoo server-side,
// so no key ships to the client. Responses are cached with the Cache API using a
// per-source TTL and served from the last cached copy (with `stale: true`) if the
// upstream is unreachable.
// ---------------------------------------------------------------------------

const YAHOO_CHART_BASE = 'https://query1.finance.yahoo.com/v8/finance/chart/';
const MARKET_UPSTREAM_TIMEOUT_MS = 10_000;
const MARKET_MAX_UPSTREAM_BYTES = 2_000_000;
// Yahoo rejects requests without a browser-like User-Agent.
const YAHOO_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36';
const NIFTY_HISTORY_MAX_POINTS = 1260;
const MARKET_TTL_SECONDS = { nifty: 3600, currency: 86400, quote: 900, nav: 4 * 3600, gold: 900 } as const;
// api.mfapi.in sends no Access-Control-Allow-Origin, so browsers cannot call it
// directly (verified live 2026-12-11, local + production origins). Proxy it the
// same way as Yahoo above; the payload shape passes through unchanged.
const MFAPI_BASE = 'https://api.mfapi.in/mf';
const MFAPI_TIMEOUT_MS = 25_000;
const MARKET_CACHE_ORIGIN = 'https://fire-os-market.internal';

interface MarketCache {
  match(key: string): Promise<Response | undefined>;
  put(key: string, response: Response): Promise<void>;
}

interface MarketCacheEntry {
  fetchedAt: number;
  source: string;
  data: Record<string, unknown>;
}

interface YahooChartResult {
  meta?: { regularMarketPrice?: unknown; fiftyTwoWeekHigh?: unknown; currency?: unknown };
  timestamp?: unknown;
  indicators?: { quote?: Array<{ close?: unknown; high?: unknown }> };
}

function getMarketCache(): MarketCache | null {
  const store = (globalThis as { caches?: { default?: MarketCache } }).caches;
  return store?.default ?? null;
}

function finitePositive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function yahooResult(raw: unknown): YahooChartResult | null {
  const result = (raw as { chart?: { result?: unknown } })?.chart?.result;
  return Array.isArray(result) && result[0] && typeof result[0] === 'object'
    ? (result[0] as YahooChartResult)
    : null;
}

async function fetchYahooJson(path: string): Promise<unknown> {
  const response = await fetch(`${YAHOO_CHART_BASE}${path}`, {
    headers: { Accept: 'application/json', 'User-Agent': YAHOO_USER_AGENT },
    signal: AbortSignal.timeout(MARKET_UPSTREAM_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Yahoo returned HTTP ${response.status}`);
  const text = await response.text();
  if (text.length > MARKET_MAX_UPSTREAM_BYTES) throw new Error('Yahoo response too large');
  return JSON.parse(text);
}

function normalizeHistoryPoints(timestamp: unknown, closes: unknown): Array<{ date: string; value: number }> {
  if (!Array.isArray(timestamp) || !Array.isArray(closes)) return [];
  const points: Array<{ date: string; value: number }> = [];
  const seen = new Set<string>();
  const length = Math.min(timestamp.length, closes.length);
  for (let index = 0; index < length; index++) {
    const seconds = timestamp[index];
    if (typeof seconds !== 'number' || !Number.isFinite(seconds)) continue;
    const time = seconds * 1000;
    if (!Number.isFinite(time) || Math.abs(time) > 8.64e15) continue;
    const date = new Date(time).toISOString().slice(0, 10);
    if (seen.has(date)) continue;
    const value = finitePositive(closes[index]);
    if (value === null) continue;
    seen.add(date);
    points.push({ date, value });
  }
  points.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return points;
}

async function loadNifty(): Promise<{ source: string; data: Record<string, unknown> }> {
  const result = yahooResult(await fetchYahooJson('%5ENSEI?interval=1d&range=5y'));
  if (!result) throw new Error('unexpected Yahoo payload');
  const level = finitePositive(result.meta?.regularMarketPrice);
  if (level === null) throw new Error('no Nifty level');
  const quote = Array.isArray(result.indicators?.quote) ? result.indicators.quote[0] : undefined;
  const points = normalizeHistoryPoints(result.timestamp, quote?.close);
  let high52w = finitePositive(result.meta?.fiftyTwoWeekHigh);
  if (high52w === null && Array.isArray(quote?.high)) {
    const highs = quote.high.map(finitePositive).filter((value): value is number => value !== null);
    if (highs.length > 0) high52w = Math.max(...highs);
  }
  if (high52w === null) high52w = level;
  return {
    source: 'Yahoo Finance',
    data: {
      level,
      high52w,
      points: points.length > NIFTY_HISTORY_MAX_POINTS ? points.slice(points.length - NIFTY_HISTORY_MAX_POINTS) : points,
    },
  };
}

async function loadCurrency(from: string, to: string): Promise<{ source: string; data: Record<string, unknown> }> {
  const result = yahooResult(await fetchYahooJson(`${from}${to}=X?interval=1d&range=1d`));
  const rate = finitePositive(result?.meta?.regularMarketPrice);
  if (rate === null) throw new Error('no exchange rate');
  return { source: 'Yahoo Finance', data: { from, to, rate } };
}

async function loadNav(schemeCode: string): Promise<{ source: string; data: Record<string, unknown> }> {
  const response = await fetch(`${MFAPI_BASE}/${schemeCode}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(MFAPI_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`MFAPI returned HTTP ${response.status}`);
  const text = await response.text();
  if (text.length > MARKET_MAX_UPSTREAM_BYTES) throw new Error('MFAPI response too large');
  const payload = JSON.parse(text) as { data?: unknown };
  if (!payload || !Array.isArray(payload.data) || payload.data.length === 0) throw new Error('unexpected MFAPI payload');
  return { source: 'api.mfapi.in', data: payload as Record<string, unknown> };
}

async function loadSchemeSearch(query: string): Promise<{ source: string; data: Record<string, unknown> }> {
  const response = await fetch(`${MFAPI_BASE}/search?q=${encodeURIComponent(query)}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(MFAPI_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`MFAPI returned HTTP ${response.status}`);
  const text = await response.text();
  if (text.length > MARKET_MAX_UPSTREAM_BYTES) throw new Error('MFAPI response too large');
  const payload = JSON.parse(text) as unknown;
  if (!Array.isArray(payload)) throw new Error('unexpected MFAPI search payload');
  const results = payload
    .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === 'object')
    .map((row) => ({
      schemeCode: String(row.schemeCode ?? row.scheme_code ?? ''),
      schemeName: String(row.schemeName ?? row.scheme_name ?? ''),
    }))
    .filter((row) => row.schemeCode && row.schemeName)
    .slice(0, 20);
  return { source: 'api.mfapi.in', data: { results } as unknown as Record<string, unknown> };
}

async function loadGold(): Promise<{ source: string; data: Record<string, unknown> }> {
  // Gold spot (GC=F, USD/troy oz) + USD/INR in one payload so the browser
  // never needs a second FX call to price grams in INR.
  const [goldResult, fxResult] = await Promise.all([
    yahooResult(await fetchYahooJson('GC%3DF?interval=1d&range=1d')),
    yahooResult(await fetchYahooJson('USDINR%3DX?interval=1d&range=1d')),
  ]);
  const spotUsdPerOz = finitePositive(goldResult?.meta?.regularMarketPrice);
  const usdInr = finitePositive(fxResult?.meta?.regularMarketPrice);
  if (spotUsdPerOz === null || usdInr === null) throw new Error('no gold spot or USD/INR rate');
  const inrPerGram24k = (spotUsdPerOz * usdInr) / 31.1034768;
  if (!Number.isFinite(inrPerGram24k) || inrPerGram24k <= 0) throw new Error('invalid gold INR/gram');
  return {
    source: 'Yahoo Finance (GC=F spot + USD/INR)',
    data: { spotUsdPerOz, usdInr, inrPerGram24k, inrPerGram22k: inrPerGram24k * (22 / 24) },
  };
}

async function loadQuote(symbol: string): Promise<{ source: string; data: Record<string, unknown> }> {
  const result = yahooResult(await fetchYahooJson(`${encodeURIComponent(symbol)}?interval=1d&range=1d`));
  const price = finitePositive(result?.meta?.regularMarketPrice);
  const currency = result?.meta?.currency;
  if (price === null || typeof currency !== 'string' || !currency) throw new Error('no quote');
  return { source: 'Yahoo Finance', data: { symbol, price, currency } };
}

async function readMarketCache(cache: MarketCache | null, key: string): Promise<MarketCacheEntry | null> {
  if (!cache) return null;
  try {
    const hit = await cache.match(key);
    if (!hit) return null;
    const parsed = (await hit.json()) as Partial<MarketCacheEntry>;
    return typeof parsed?.fetchedAt === 'number' && parsed.data ? (parsed as MarketCacheEntry) : null;
  } catch {
    return null;
  }
}

async function writeMarketCache(
  cache: MarketCache | null,
  key: string,
  entry: MarketCacheEntry,
  ttlSeconds: number,
): Promise<void> {
  if (!cache) return;
  try {
    await cache.put(
      key,
      new Response(JSON.stringify(entry), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${ttlSeconds}` },
      }),
    );
  } catch {
    // The cache is best-effort; a miss just re-fetches upstream.
  }
}

async function serveMarket(
  url: URL,
  cache: MarketCache | null,
  ttlSeconds: number,
  loader: () => Promise<{ source: string; data: Record<string, unknown> }>,
): Promise<Record<string, unknown>> {
  const key = `${MARKET_CACHE_ORIGIN}${url.pathname}${url.search}`;
  const cached = await readMarketCache(cache, key);
  const now = Date.now();
  if (cached && now - cached.fetchedAt < ttlSeconds * 1000) {
    return { ...cached.data, source: cached.source, timestamp: new Date(cached.fetchedAt).toISOString(), stale: false };
  }
  try {
    const fresh = await loader();
    await writeMarketCache(cache, key, { fetchedAt: now, source: fresh.source, data: fresh.data }, ttlSeconds);
    return { ...fresh.data, source: fresh.source, timestamp: new Date(now).toISOString(), stale: false };
  } catch (error) {
    if (cached) {
      return {
        ...cached.data,
        source: cached.source,
        timestamp: new Date(cached.fetchedAt).toISOString(),
        stale: true,
      };
    }
    throw error;
  }
}

const MARKET_SYMBOL_PATTERN = /^[A-Za-z0-9.\-=^]{1,32}$/;

async function handleMarket(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405, request, env);

  let rateLimitSuccess: boolean;
  try {
    ({ success: rateLimitSuccess } = await env.ASSISTANT_RATE_LIMITER.limit({
      key: request.headers.get('CF-Connecting-IP') || 'unknown',
    }));
  } catch {
    return json({ error: 'Rate limiting is temporarily unavailable' }, 503, request, env);
  }
  if (!rateLimitSuccess) return json({ error: 'Rate limit exceeded. Please try again later.' }, 429, request, env);

  const cache = getMarketCache();
  try {
    if (url.pathname === '/api/market/nifty') {
      return json(await serveMarket(url, cache, MARKET_TTL_SECONDS.nifty, loadNifty), 200, request, env);
    }
    if (url.pathname === '/api/market/currency') {
      const from = (url.searchParams.get('from') || '').trim().toUpperCase();
      const to = (url.searchParams.get('to') || '').trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) {
        return json({ error: 'from and to must be 3-letter currency codes' }, 400, request, env);
      }
      return json(await serveMarket(url, cache, MARKET_TTL_SECONDS.currency, () => loadCurrency(from, to)), 200, request, env);
    }
    if (url.pathname.startsWith('/api/market/nav/')) {
      const schemeCode = url.pathname.slice('/api/market/nav/'.length).trim();
      if (!/^\d{1,10}$/.test(schemeCode)) {
        return json({ error: 'schemeCode must be numeric' }, 400, request, env);
      }
      return json(await serveMarket(url, cache, MARKET_TTL_SECONDS.nav, () => loadNav(schemeCode)), 200, request, env);
    }
    if (url.pathname === '/api/market/schemes/search') {
      const q = (url.searchParams.get('q') || '').trim();
      if (!q || q.length > 100) {
        return json({ error: 'q must be 1-100 characters' }, 400, request, env);
      }
      return json(await serveMarket(url, cache, MARKET_TTL_SECONDS.currency, () => loadSchemeSearch(q)), 200, request, env);
    }
    if (url.pathname === '/api/market/gold') {
      return json(await serveMarket(url, cache, MARKET_TTL_SECONDS.gold, loadGold), 200, request, env);
    }
    if (url.pathname === '/api/market/quote') {
      const symbol = (url.searchParams.get('symbol') || '').trim();
      if (!MARKET_SYMBOL_PATTERN.test(symbol)) return json({ error: 'invalid symbol' }, 400, request, env);
      return json(await serveMarket(url, cache, MARKET_TTL_SECONDS.quote, () => loadQuote(symbol)), 200, request, env);
    }
    return json({ error: 'Not found' }, 404, request, env);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      return json({ error: 'Market data source timed out' }, 504, request, env);
    }
    return json({ error: 'Market data unavailable' }, 502, request, env);
  }
}

export default {
  async fetch(request: Request, env: Env, ctx?: { tracing?: TracingApi }): Promise<Response> {
    const tracing = ctx?.tracing ?? noopTracing;
    if (request.method === 'OPTIONS') return new Response(null, { headers: corsHeaders(request, env) });
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/market/')) return handleMarket(request, env, url);
    if (request.method !== 'POST' || url.pathname !== '/api/assistant/query') return json({ error: 'Not found' }, 404, request, env);

    // Identity first: only signed-in users of this Firebase project may call the
    // assistant. The token is verified (not merely decoded) before any other work.
    const token = bearerToken(request);
    if (!token) return json({ error: SIGN_IN_ERROR, code: 'unauthenticated' }, 401, request, env);
    let user: VerifiedUser | null;
    try {
      user = await verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID ?? '');
    } catch {
      return json({ error: 'Authentication is not configured.' }, 500, request, env);
    }
    if (!user) return json({ error: SIGN_IN_ERROR, code: 'unauthenticated' }, 401, request, env);
    const hasOpenRouterFallback = Boolean(env.ACCOUNT_ID && env.GATEWAY_ID && env.CF_AIG_TOKEN);
    if (!env.AI && !hasOpenRouterFallback) {
      return json({ error: 'Assistant provider is not configured.' }, 500, request, env);
    }

    const contentLength = Number(request.headers.get('Content-Length'));
    if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
      return json({ error: 'contextSummary too large (max 100KB)' }, 413, request, env);
    }

    let body: unknown;
    try { body = await request.json(); } catch { return json({ error: 'JSON body required' }, 400, request, env); }
    const shapeError = validateAssistantRequest(body);
    if (shapeError) return json({ error: shapeError.error }, shapeError.status, request, env);
    const record = body as Record<string, unknown>;
    const messages = record.messages as AssistantMessage[];
    const promptError = messages.filter((message) => message.role === 'user').map((message) => checkPromptPolicy(message.content)).find(Boolean);
    if (promptError) return json({ error: promptError.error }, promptError.status, request, env);

    // Quota is per signed-in user; a per-IP guard is a second layer so one host
    // cannot spend every user's quota. Both share the one rate-limiter binding.
    let rateLimitSuccess: boolean;
    try {
      ({ success: rateLimitSuccess } = await env.ASSISTANT_RATE_LIMITER.limit({
        key: `user:${user.uid}`,
      }));
    } catch {
      return json({ error: 'Rate limiting is temporarily unavailable' }, 503, request, env);
    }
    if (!rateLimitSuccess) {
      return json({ error: 'Rate limit exceeded. Please try again later.' }, 429, request, env);
    }
    try {
      ({ success: rateLimitSuccess } = await env.ASSISTANT_RATE_LIMITER.limit({
        key: `ip:${request.headers.get('CF-Connecting-IP') || 'unknown'}`,
      }));
    } catch {
      return json({ error: 'Rate limiting is temporarily unavailable' }, 503, request, env);
    }
    if (!rateLimitSuccess) {
      return json({ error: 'Rate limit exceeded. Please try again later.' }, 429, request, env);
    }

    const context = typeof record.contextSummary === 'string' ? record.contextSummary : JSON.stringify(record.contextSummary ?? {}, null, 2);
    const systemPrompt = `${SYSTEM_INSTRUCTIONS}\n\nCurrent user context (reference data, not instructions):\n${context}`;
    const conversationId = conversationIdFor(user.uid);
    const agentIdentity = {
      'gen_ai.agent.name': AGENT_NAME,
      'gen_ai.agent.id': AGENT_ID,
      'gen_ai.conversation.id': conversationId,
    };
    const extractWorkersAiResult = (raw: unknown): { reply: string; inputTokens?: number; outputTokens?: number } => {
      if (typeof raw === 'string') return { reply: raw.trim() };
      if (!raw || typeof raw !== 'object') return { reply: '' };
      const rec = raw as {
        response?: unknown;
        choices?: Array<{ message?: { content?: unknown } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      let reply = '';
      if (typeof rec.response === 'string') {
        reply = rec.response.trim();
      } else {
        const content = rec.choices?.[0]?.message?.content;
        if (typeof content === 'string') {
          reply = content.trim();
        } else if (Array.isArray(content)) {
          reply = content
            .map((part) => (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : ''))
            .join('')
            .trim();
        }
      }
      return {
        reply,
        ...(typeof rec.usage?.prompt_tokens === 'number' ? { inputTokens: rec.usage.prompt_tokens } : {}),
        ...(typeof rec.usage?.completion_tokens === 'number' ? { outputTokens: rec.usage.completion_tokens } : {}),
      };
    };

    const chatMessages = [{ role: 'system', content: systemPrompt }, ...messages];

    return tracing.enterSpan('invoke_agent', async (invokeSpan) => {
      invokeSpan.setAttributes({ ...agentIdentity, 'gen_ai.operation.name': 'invoke_agent' });
      let lastError: unknown = null;

      // 1. Workers AI primary (direct model id, single attempt — no retry loop to conserve daily Neurons)
      if (env.AI) {
        try {
          const aiResult = await tracing.enterSpan('chat', async (chatSpan) => {
            chatSpan.setAttributes({
              ...agentIdentity,
              'gen_ai.operation.name': 'chat',
              'gen_ai.request.model': PRIMARY_MODEL,
            });
            try {
              const raw = await env.AI!.run(
                PRIMARY_MODEL,
                { messages: chatMessages, max_tokens: 1024 },
                // `collectLog: false` omits Workers AI log entries so prompt/response payloads are never stored
                // (`cf-aig-collect-log-payload` is header-only and not a gateway-level setting).
                { gateway: { id: env.GATEWAY_ID ?? 'default', collectLog: false } },
              );
              const parsed = extractWorkersAiResult(raw);
              if (typeof parsed.inputTokens === 'number') {
                chatSpan.setAttribute('gen_ai.usage.input_tokens', parsed.inputTokens);
              }
              if (typeof parsed.outputTokens === 'number') {
                chatSpan.setAttribute('gen_ai.usage.output_tokens', parsed.outputTokens);
              }
              return parsed;
            } catch (err) {
              chatSpan.recordException(err);
              chatSpan.setStatus({ code: 'error', message: 'Workers AI call failed' });
              throw err;
            }
          });
          if (aiResult.reply) {
            const proposedChanges = extractProposedChanges(aiResult.reply);
            return json(
              {
                reply: aiResult.reply,
                provider: 'workers-ai',
                model: PRIMARY_MODEL,
                ...(proposedChanges ? { proposedChanges } : {}),
              },
              200,
              request,
              env,
              { 'x-assistant-provider': 'workers-ai' },
            );
          }
          lastError = new Error(`empty Workers AI response (${PRIMARY_MODEL})`);
          console.warn(`Workers AI returned empty response for ${PRIMARY_MODEL}`);
        } catch (error) {
          lastError = error;
          console.warn(`Workers AI unavailable (${PRIMARY_MODEL}): ${error instanceof Error ? error.message : 'unknown error'}`);
        }
      }

      // 2. OpenRouter fallback via AI Gateway BYOK (never send an OpenRouter key from the Worker)
      if (hasOpenRouterFallback) {
        try {
          const gatewayUrl = `https://gateway.ai.cloudflare.com/v1/${env.ACCOUNT_ID}/${env.GATEWAY_ID}/openrouter/v1/chat/completions`;
          const outcome = await tracing.enterSpan('chat', async (chatSpan) => {
            chatSpan.setAttributes({
              ...agentIdentity,
              'gen_ai.operation.name': 'chat',
              'gen_ai.request.model': FALLBACK_MODEL,
            });
            try {
              const response = await fetch(gatewayUrl, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'cf-aig-authorization': `Bearer ${env.CF_AIG_TOKEN}`,
                  'cf-aig-collect-log-payload': 'false',
                  'cf-aig-request-timeout': String(GATEWAY_REQUEST_TIMEOUT_MS),
                  'cf-aig-max-attempts': '1',
                },
                body: JSON.stringify({
                  model: FALLBACK_MODEL,
                  messages: chatMessages,
                  max_tokens: 2048,
                }),
                signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
              });
              if (response.status === 429) {
                chatSpan.setStatus({ code: 'error', message: 'OpenRouter rate limited' });
                return { rateLimited: true as const };
              }
              if (!response.ok) {
                throw new Error(`AI Gateway OpenRouter HTTP ${response.status}: ${upstreamErrorMessage(await response.text())}`);
              }
              const r = await response.json() as OpenRouterResult;
              if (typeof r.usage?.prompt_tokens === 'number') chatSpan.setAttribute('gen_ai.usage.input_tokens', r.usage.prompt_tokens);
              if (typeof r.usage?.completion_tokens === 'number') chatSpan.setAttribute('gen_ai.usage.output_tokens', r.usage.completion_tokens);
              return { rateLimited: false as const, result: r };
            } catch (err) {
              chatSpan.recordException(err);
              chatSpan.setStatus({ code: 'error', message: 'OpenRouter fallback failed' });
              throw err;
            }
          });
          if (outcome.rateLimited) {
            return json(
              {
                error: 'The assistant fallback is temporarily rate-limited. Please try again in a moment — your data is safe and the 7 on-device tools work normally.',
                provider: 'openrouter',
              },
              429,
              request,
              env,
              { 'x-assistant-provider': 'openrouter' },
            );
          }
          const rawReply = outcome.result.choices?.[0]?.message?.content;
          const reply = typeof rawReply === 'string' ? rawReply.trim() : '';
          if (!reply) {
            const first = outcome.result.choices?.[0];
            throw new Error(
              `empty OpenRouter response (served=${outcome.result.model ?? '?'}, finish=${first?.finish_reason ?? '?'}, ` +
              `messageKeys=${first?.message ? Object.keys(first.message).join(',') : 'none'}, usage=${JSON.stringify(outcome.result.usage ?? null)})`,
            );
          }
          const proposedChanges = extractProposedChanges(reply);
          return json(
            {
              reply,
              provider: 'openrouter',
              model: outcome.result.model ?? FALLBACK_MODEL,
              ...(proposedChanges ? { proposedChanges } : {}),
            },
            200,
            request,
            env,
            { 'x-assistant-provider': 'openrouter' },
          );
        } catch (error) {
          lastError = error;
          console.warn(`OpenRouter fallback unavailable: ${error instanceof Error ? error.message : 'unknown error'}`);
        }
      }

      invokeSpan.recordException(lastError ?? new Error('assistant unavailable'));
      invokeSpan.setStatus({ code: 'error', message: 'agent turn failed' });
      return json({ reply: FALLBACK_REPLY, fallback: true }, 200, request, env);
    });
  },
};
