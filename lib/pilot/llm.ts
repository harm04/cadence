import 'server-only';
import { getSecret } from '@/lib/settings';

/**
 * Pilot's model call (spec 7): Groq llama-3.3-70b-versatile first, Gemini
 * gemini-2.0-flash as the fallback on an error or a rate limit. Both speak the
 * OpenAI chat format, so one request shape serves both.
 */

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: LlmToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface LlmToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface LlmTool {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface LlmResult {
  message: LlmMessage;
  model: string;
}

/**
 * Model ids, newest first. GROQ_MODEL / GEMINI_MODEL (server environment) win
 * when set; otherwise each id is tried in turn, and an id the provider has
 * retired (HTTP 400, 404 or 410) falls through to the next one.
 */
const PROVIDERS = [
  {
    key: 'groq' as const,
    url: 'https://api.groq.com/openai/v1/chat/completions',
    env: 'GROQ_MODEL',
    models: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile'],
  },
  {
    key: 'gemini' as const,
    url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    env: 'GEMINI_MODEL',
    models: ['gemini-2.5-flash', 'gemini-2.0-flash'],
  },
];

export type LlmProviderKey = (typeof PROVIDERS)[number]['key'];

export function modelsFor(key: LlmProviderKey): string[] {
  const p = PROVIDERS.find((x) => x.key === key)!;
  const override = (process.env[p.env] ?? '').trim();
  return override ? [override] : p.models;
}

const RETIRED = new Set([400, 404, 410]);

export class LlmUnavailableError extends Error {
  /** True when at least one provider key exists, so the failure is the provider's, not a missing setup. */
  readonly configured: boolean;
  constructor(message = 'Pilot AI is not available right now.', configured = false) {
    super(message);
    this.name = 'LlmUnavailableError';
    this.configured = configured;
  }
}

/** One small chat call. Returns the HTTP status and, when it worked, the message. Never logs or returns the key. */
export async function callProvider(
  key: LlmProviderKey,
  apiKey: string,
  model: string,
  body: Record<string, unknown>,
): Promise<{ status: number; message: LlmMessage | null; detail: string }> {
  const p = PROVIDERS.find((x) => x.key === key)!;
  const res = await fetch(p.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, ...body }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let detail = '';
    try {
      const j = JSON.parse(text) as { error?: { message?: string } } | Array<{ error?: { message?: string } }>;
      detail = (Array.isArray(j) ? j[0]?.error?.message : j.error?.message) ?? '';
    } catch {
      // Not JSON: leave the detail empty.
    }
    return { status: res.status, message: null, detail: detail.slice(0, 200) };
  }
  const json = (await res.json().catch(() => ({}))) as { choices?: Array<{ message?: LlmMessage }> };
  return { status: res.status, message: json.choices?.[0]?.message ?? null, detail: '' };
}

export async function chat(
  messages: LlmMessage[],
  opts: { tools?: LlmTool[]; temperature?: number; maxTokens?: number } = {},
): Promise<LlmResult> {
  let lastError = 'No AI key is set. Add a Groq or Gemini key in Manage.';
  let configured = false;
  for (const p of PROVIDERS) {
    const { value: key } = await getSecret(p.key).catch(() => ({ value: null }));
    if (!key) continue;
    configured = true;
    for (const model of modelsFor(p.key)) {
      try {
        const r = await callProvider(p.key, key, model, {
          messages,
          temperature: opts.temperature ?? 0.2,
          max_tokens: opts.maxTokens ?? 800,
          ...(opts.tools?.length ? { tools: opts.tools, tool_choice: 'auto' } : {}),
        });
        if (r.message) return { message: r.message, model };
        lastError = r.status === 200 ? `${p.key} sent an empty answer` : `${p.key} answered ${r.status}`;
        // Logged for the server operator: provider, model and status only, never the key.
        console.error(`Pilot model call failed: provider=${p.key} model=${model} status=${r.status}${r.detail ? ` detail=${r.detail}` : ''}`);
        if (!RETIRED.has(r.status)) break;
      } catch (err) {
        lastError = `${p.key}: ${err instanceof Error ? err.message : 'request failed'}`;
        console.error(`Pilot model call failed: provider=${p.key} model=${model} error=${err instanceof Error ? err.name : 'unknown'}`);
        break;
      }
    }
  }
  throw new LlmUnavailableError(lastError, configured);
}
