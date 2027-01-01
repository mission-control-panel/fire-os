/**
 * Client for POST /api/assistant/query.
 * Uses same-origin by default. VITE_ASSISTANT_API_URL may point at a public
 * proxy such as Cloudflare Workers; API keys remain server-side.
 */

export type AssistantProvider = 'workers-ai' | 'openrouter';

export interface AssistantQueryResponse {
  reply: string;
  proposedChanges?: Record<string, unknown>;
  provider?: AssistantProvider;
  model?: string;
}

export interface AssistantConversationMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** Keep the longest valid suffix: user-starting, alternating, user-ending. */
export function normalizeConversationMessages(messages: AssistantConversationMessage[]): AssistantConversationMessage[] {
  const clean = messages
    .map((message) => ({ role: message.role, content: message.content.trim() }))
    .filter((message) => message.content);
  const end = clean.length - 1;
  if (end < 0 || clean[end].role !== 'user') return [];
  for (let start = Math.max(0, end - 11); start <= end; start += 1) {
    const candidate = clean.slice(start, end + 1);
    if (candidate[0].role !== 'user' || candidate.length % 2 === 0) continue;
    if (candidate.every((message, index) => message.role === (index % 2 === 0 ? 'user' : 'assistant'))) return candidate;
  }
  return [{ role: 'user', content: clean[end].content }];
}

export class AssistantRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = 'AssistantRequestError';
  }
}

const DEFAULT_TIMEOUT_MS = 30000;

function assistantQueryUrl(): string {
  const base = import.meta.env.VITE_ASSISTANT_API_URL?.trim();
  return `${base ? base.replace(/\/$/, '') : ''}/api/assistant/query`;
}

/**
 * Send a question + sanitized context summary to the assistant proxy.
 * Throws AssistantRequestError on non-2xx responses.
 */
export async function queryAssistant(
  question: string,
  contextSummary: unknown,
  options: {
    sendExact?: boolean;
    timeoutMs?: number;
    messages?: AssistantConversationMessage[];
    /** Firebase ID token. The Worker rejects the request without a valid one. */
    idToken?: string;
  } = {}
): Promise<AssistantQueryResponse> {
  const normalizedQuestion = question.trim();
  const normalizedMessages = normalizeConversationMessages(
    options.messages ?? [{ role: 'user', content: normalizedQuestion }]
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const resp = await fetch(assistantQueryUrl(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(options.idToken ? { Authorization: `Bearer ${options.idToken}` } : {}),
      },
      body: JSON.stringify({
        question: normalizedQuestion,
        contextSummary,
        messages: normalizedMessages,
        ...(options.sendExact !== undefined ? { sendExact: options.sendExact } : {}),
      }),
      signal: controller.signal,
    });

    const contentType = resp.headers?.get?.('content-type') ?? '';
    const data: unknown = await resp.json().catch(() => ({}));
    const rec = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;

    if (!resp.ok) {
      throw new AssistantRequestError(
        typeof rec.error === 'string' ? rec.error : `Request failed (${resp.status})`,
        resp.status
      );
    }

    if (contentType && !contentType.includes('application/json')) {
      throw new AssistantRequestError(
        'Assistant API endpoint did not return JSON. Check VITE_ASSISTANT_API_URL.',
        502
      );
    }

    const headerProvider = resp.headers?.get?.('x-assistant-provider');
    const rawProvider = typeof rec.provider === 'string' ? rec.provider : headerProvider;
    const provider: AssistantProvider | undefined =
      rawProvider === 'workers-ai' || rawProvider === 'openrouter' ? rawProvider : undefined;

    return {
      reply: typeof rec.reply === 'string' ? rec.reply : '',
      ...(rec.proposedChanges && typeof rec.proposedChanges === 'object'
        ? { proposedChanges: rec.proposedChanges as Record<string, unknown> }
        : {}),
      ...(provider ? { provider } : {}),
      ...(typeof rec.model === 'string' && rec.model ? { model: rec.model } : {}),
    };
  } finally {
    clearTimeout(timer);
  }
}
