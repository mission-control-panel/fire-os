import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';

const { verifyMock } = vi.hoisted(() => ({ verifyMock: vi.fn() }));

vi.mock('../src/firebase-auth', () => ({
  verifyFirebaseIdToken: verifyMock,
  AuthConfigError: class AuthConfigError extends Error {},
}));

const PRIMARY_ORIGIN = 'https://fire-os-dd6d6.firebaseapp.com';

const env = {
  ACCOUNT_ID: 'b7132018044bd3e02dfe589528000ea6',
  GATEWAY_ID: 'default',
  CF_AIG_TOKEN: 'test-aig-token',
  FIREBASE_PROJECT_ID: 'fire-os-test',
  ASSISTANT_RATE_LIMITER: { limit: vi.fn().mockResolvedValue({ success: true }) },
  ALLOWED_ORIGIN: `${PRIMARY_ORIGIN},https://fire-os-dd6d6.web.app,http://localhost:5173`,
};

function queryRequest(overrides: Record<string, unknown> = {}, headers: HeadersInit = {}) {
  const question =
    typeof overrides.question === 'string' ? overrides.question : 'How is my plan progressing?';
  const body = {
    question,
    contextSummary: { portfolioValue: 100 },
    messages: [{ role: 'user', content: question }],
    ...overrides,
  };
  return new Request('https://worker.example/api/assistant/query', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: PRIMARY_ORIGIN,
      Authorization: 'Bearer valid-token',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  verifyMock.mockReset();
  verifyMock.mockResolvedValue({ uid: 'user-1' });
});

afterEach(() => vi.unstubAllGlobals());

describe('Assistant Worker', () => {
  it.each([
    'https://fire-os-dd6d6.firebaseapp.com',
    'https://fire-os-dd6d6.web.app',
    'http://localhost:5173',
  ])('answers preflight requests for the allowed origin %s', async (origin) => {
    const response = await worker.fetch(
      new Request('https://worker.example/api/assistant/query', {
        method: 'OPTIONS',
        headers: { Origin: origin },
      }),
      env,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin);
  });

  it('allows the Authorization header in the CORS preflight', async () => {
    const response = await worker.fetch(
      new Request('https://worker.example/api/assistant/query', {
        method: 'OPTIONS',
        headers: { Origin: PRIMARY_ORIGIN },
      }),
      env,
    );

    expect(response.headers.get('Access-Control-Allow-Headers')).toContain('Authorization');
  });

  it('echoes a disallowed origin instead of granting it access', async () => {
    const response = await worker.fetch(
      new Request('https://worker.example/api/assistant/query', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      }),
      env,
    );

    expect(response.headers.get('Access-Control-Allow-Origin')).not.toBe('https://evil.example');
  });

  it('tolerates whitespace around the origin allowlist', async () => {
    const spacedEnv = { ...env, ALLOWED_ORIGIN: ' https://a.example , https://b.example ' };
    const response = await worker.fetch(
      new Request('https://worker.example/api/assistant/query', {
        method: 'OPTIONS',
        headers: { Origin: 'https://b.example' },
      }),
      spacedEnv,
    );

    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://b.example');
  });

  it('rejects unknown routes and methods without calling the provider', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await worker.fetch(new Request('https://worker.example/other'), env);

    expect(response.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a missing token with 401 before doing any other work', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const limiter = { limit: vi.fn() };

    const { Authorization: _drop, ...withoutAuth } = {
      'Content-Type': 'application/json',
      Origin: PRIMARY_ORIGIN,
      Authorization: 'Bearer valid-token',
    };
    void _drop;
    const response = await worker.fetch(
      new Request('https://worker.example/api/assistant/query', {
        method: 'POST',
        headers: withoutAuth,
        body: JSON.stringify({}),
      }),
      { ...env, ASSISTANT_RATE_LIMITER: limiter },
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'unauthenticated' });
    expect(verifyMock).not.toHaveBeenCalled();
    expect(limiter.limit).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an invalid or expired token with 401', async () => {
    verifyMock.mockResolvedValue(null);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await worker.fetch(queryRequest(), env);

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'unauthenticated' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 500 when the Worker has no project id to verify against', async () => {
    const { AuthConfigError } = await import('../src/firebase-auth');
    verifyMock.mockRejectedValue(new AuthConfigError('no project id'));
    const { FIREBASE_PROJECT_ID: _drop, ...envWithoutProject } = env;
    void _drop;

    const response = await worker.fetch(queryRequest(), envWithoutProject);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Authentication is not configured.' });
  });

  it('answers a valid token and keys the quota by the verified uid', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        status: 200,
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const limiter = { limit: vi.fn().mockResolvedValue({ success: true }) };

    const response = await worker.fetch(queryRequest({}, { 'CF-Connecting-IP': '203.0.113.7' }), {
      ...env,
      ASSISTANT_RATE_LIMITER: limiter,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ reply: 'ok' });
    expect(verifyMock).toHaveBeenCalledWith('valid-token', 'fire-os-test');
    expect(limiter.limit).toHaveBeenNthCalledWith(1, { key: 'user:user-1' });
    expect(limiter.limit).toHaveBeenNthCalledWith(2, { key: 'ip:203.0.113.7' });
  });

  it('rejects invalid request shape before calling the provider', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await worker.fetch(queryRequest({ messages: [] }), env);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('messages') });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects invalid message roles with the existing 400 response', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await worker.fetch(
      queryRequest({ messages: [{ role: 'system', content: 'How is my plan progressing?' }] }),
      env,
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: 'messages must alternate user/assistant with text content only',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects destructive requests before calling the provider', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await worker.fetch(
      queryRequest({ question: 'Delete everything in my account' }),
      env,
    );

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 429 when the per-user rate limit is exceeded', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const rateLimitedEnv = {
      ...env,
      ASSISTANT_RATE_LIMITER: { limit: vi.fn().mockResolvedValue({ success: false }) },
    };

    const response = await worker.fetch(queryRequest(), rateLimitedEnv);

    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({
      error: 'Rate limit exceeded. Please try again later.',
    });
    expect(rateLimitedEnv.ASSISTANT_RATE_LIMITER.limit).toHaveBeenCalledTimes(1);
    expect(rateLimitedEnv.ASSISTANT_RATE_LIMITER.limit).toHaveBeenCalledWith({
      key: 'user:user-1',
    });
  });

  it('returns 429 when the per-IP guard trips after the user quota passes', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const limiter = {
      limit: vi
        .fn()
        .mockResolvedValueOnce({ success: true })
        .mockResolvedValueOnce({ success: false }),
    };

    const response = await worker.fetch(queryRequest({}, { 'CF-Connecting-IP': '198.51.100.9' }), {
      ...env,
      ASSISTANT_RATE_LIMITER: limiter,
    });

    expect(response.status).toBe(429);
    expect(limiter.limit).toHaveBeenNthCalledWith(1, { key: 'user:user-1' });
    expect(limiter.limit).toHaveBeenNthCalledWith(2, { key: 'ip:198.51.100.9' });
  });

  it('returns 503 when the rate limiter itself is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const brokenEnv = {
      ...env,
      ASSISTANT_RATE_LIMITER: { limit: vi.fn().mockRejectedValue(new Error('down')) },
    };

    const response = await worker.fetch(queryRequest(), brokenEnv);

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Rate limiting is temporarily unavailable' });
  });

  it('forwards validated context and only returns allowed proposal fields', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  '```json\n{"profile":{"age":40},"currentUser":"ignored","unknown":"ignored"}\n```',
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const response = await worker.fetch(
      queryRequest({
        contextSummary: {
          valuation: {
            coveragePercent: 50,
            unpricedHoldings: 1,
            staleHoldings: 1,
            status: 'partial',
          },
          exact: { netWorth: 100 },
        },
      }),
      env,
    );
    const [requestUrl, requestInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = requestInit.headers as Record<string, string>;
    const payload = JSON.parse(requestInit.body as string);

    expect(response.status).toBe(200);
    expect(response.headers.get('x-assistant-provider')).toBe('openrouter');
    expect(await response.json()).toEqual({
      reply: '```json\n{"profile":{"age":40},"currentUser":"ignored","unknown":"ignored"}\n```',
      provider: 'openrouter',
      model: 'openrouter/free',
      proposedChanges: { profile: { age: 40 } },
    });
    expect(requestUrl).toBe(
      'https://gateway.ai.cloudflare.com/v1/b7132018044bd3e02dfe589528000ea6/default/openrouter/v1/chat/completions',
    );
    expect(headers['cf-aig-authorization']).toBe('Bearer test-aig-token');
    expect(headers['cf-aig-collect-log-payload']).toBe('false');
    expect(headers['cf-aig-request-timeout']).toBe('15000');
    expect(headers['cf-aig-max-attempts']).toBe('1');
    expect(headers.Authorization).toBeUndefined();
    expect(payload.model).toBe('openrouter/free');
    expect(payload.messages[0].content).toContain('Current user context');
    expect(payload.messages[0].content).toContain('partial');
    expect(payload.messages[0].content).toContain('do not recommend trades');
    expect(payload.max_tokens).toBe(2048);
    expect(requestInit.signal).toBeInstanceOf(AbortSignal);
  });

  it('traces one invoke_agent turn with a nested chat span (metadata only)', async () => {
    const spans: Array<{ name: string; attrs: Record<string, unknown> }> = [];
    const tracing = {
      enterSpan: async (name: string, callback: (span: unknown) => Promise<unknown>) => {
        const rec = { name, attrs: {} as Record<string, unknown> };
        spans.push(rec);
        const span: Record<string, unknown> = {
          setAttribute: (key: string, value: unknown) => {
            rec.attrs[key] = value;
            return span;
          },
          setAttributes: (attrs: Record<string, unknown>) => {
            Object.assign(rec.attrs, attrs);
            return span;
          },
          recordException: () => undefined,
          setStatus: () => span,
        };
        return callback(span);
      },
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'ok' } }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const response = await worker.fetch(queryRequest(), env, {
      tracing,
    } as never);

    expect(response.status).toBe(200);
    expect(spans.map((s) => s.name)).toEqual(['invoke_agent', 'chat']);
    for (const s of spans) {
      expect(s.attrs['gen_ai.agent.name']).toBe('fire-os-assistant');
      expect(s.attrs['gen_ai.agent.id']).toBe('fire-os-assistant-production');
      expect(s.attrs['gen_ai.conversation.id']).toMatch(/^user-[0-9a-f]{8}$/);
    }
    expect(spans[0].attrs['gen_ai.operation.name']).toBe('invoke_agent');
    expect(spans[1].attrs['gen_ai.operation.name']).toBe('chat');
    expect(spans[1].attrs['gen_ai.request.model']).toBe('openrouter/free');
    expect(spans[1].attrs['gen_ai.usage.input_tokens']).toBe(10);
    expect(spans[1].attrs['gen_ai.usage.output_tokens']).toBe(5);
    const allKeys = spans.flatMap((s) => Object.keys(s.attrs));
    expect(allKeys.some((k) => k.includes('messages') || k.includes('system_instructions'))).toBe(
      false,
    );
  });

  it('degrades to a deterministic fallback reply when the provider fails', async () => {
    const fetchMock = vi.fn().mockImplementation(
      async () =>
        new Response(JSON.stringify({ error: { message: 'provider unavailable' } }), {
          status: 502,
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const response = await worker.fetch(queryRequest(), env);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.fallback).toBe(true);
    expect(body.reply).toContain('temporarily unavailable');
    expect(JSON.stringify(body)).not.toContain('provider unavailable');
  });

  it('returns a friendly 429 when the OpenRouter fallback is rate-limited', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429 }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const response = await worker.fetch(queryRequest(), env);
    const body = await response.json();

    expect(response.status).toBe(429);
    expect(response.headers.get('x-assistant-provider')).toBe('openrouter');
    expect(body.provider).toBe('openrouter');
    expect(body.error).toContain('rate-limited');
  });

  it('degrades to a deterministic fallback reply when the provider times out', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new DOMException('timed out', 'TimeoutError')),
    );

    const response = await worker.fetch(queryRequest(), env);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ fallback: true });
  });

  it('rejects requests whose declared body size exceeds the limit', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const request = new Request('https://worker.example/api/assistant/query', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': '100001',
        Authorization: 'Bearer valid-token',
      },
      body: '{}',
    });

    const response = await worker.fetch(request, env);

    expect(response.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects serialized bodies over 100KB with the existing 413 response', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await worker.fetch(
      queryRequest({ contextSummary: { blob: 'x'.repeat(100_001) } }),
      env,
    );

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: 'contextSummary too large (max 100KB)' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses Workers AI direct model via AI Gateway without requiring CF_AIG_TOKEN', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const run = vi.fn().mockResolvedValue({ response: 'Workers AI reply' });
    const { CF_AIG_TOKEN: _drop, ...envWithoutToken } = env;
    void _drop;

    const response = await worker.fetch(queryRequest(), {
      ...envWithoutToken,
      AI: { run },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('x-assistant-provider')).toBe('workers-ai');
    expect(await response.json()).toEqual({
      reply: 'Workers AI reply',
      provider: 'workers-ai',
      model: '@cf/zai-org/glm-4.7-flash',
    });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(
      '@cf/zai-org/glm-4.7-flash',
      {
        messages: expect.arrayContaining([
          expect.objectContaining({ role: 'system' }),
          { role: 'user', content: 'How is my plan progressing?' },
        ]),
        max_tokens: 1024,
      },
      { gateway: { id: 'default', collectLog: false } },
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falls back to OpenRouter when Workers AI returns whitespace only', async () => {
    const run = vi.fn().mockResolvedValue({ response: '   \n  ' });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'OpenRouter answered' } }],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const response = await worker.fetch(queryRequest(), {
      ...env,
      AI: { run },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('x-assistant-provider')).toBe('openrouter');
    expect(await response.json()).toEqual({
      reply: 'OpenRouter answered',
      provider: 'openrouter',
      model: 'openrouter/free',
    });
    expect(run).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('falls back once to OpenRouter via AI Gateway BYOK when Workers AI fails', async () => {
    const run = vi.fn().mockRejectedValue(new Error('daily neurons exceeded'));
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          model: 'google/gemma-4-26b-a4b-it:free',
          choices: [{ message: { content: '```json\n{"profile":{"age":35}}\n```' } }],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const response = await worker.fetch(queryRequest(), {
      ...env,
      AI: { run },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('x-assistant-provider')).toBe('openrouter');
    expect(await response.json()).toEqual({
      reply: '```json\n{"profile":{"age":35}}\n```',
      provider: 'openrouter',
      model: 'google/gemma-4-26b-a4b-it:free',
      proposedChanges: { profile: { age: 35 } },
    });
    // Single attempt only — no retry loop burning daily Neurons.
    expect(run).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(headers['cf-aig-authorization']).toBe('Bearer test-aig-token');
    expect(headers['cf-aig-request-timeout']).toBe('15000');
    expect(headers['cf-aig-max-attempts']).toBe('1');
    expect(headers.Authorization).toBeUndefined();
  });

  it('returns safe fallback when primary fails and CF_AIG_TOKEN is absent', async () => {
    const run = vi.fn().mockRejectedValue(new Error('unavailable'));
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { CF_AIG_TOKEN: _drop, ...envWithoutToken } = env;
    void _drop;

    const response = await worker.fetch(queryRequest(), {
      ...envWithoutToken,
      AI: { run },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ fallback: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 500 when neither Workers AI nor AI Gateway fallback is configured', async () => {
    const { CF_AIG_TOKEN: _drop, ...envWithoutProviders } = env;
    void _drop;

    const response = await worker.fetch(queryRequest(), envWithoutProviders);

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Assistant provider is not configured.' });
  });
});
