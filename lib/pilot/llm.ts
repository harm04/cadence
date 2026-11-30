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

const PROVIDERS = [
  { key: 'groq' as const, url: 'https://api.groq.com/openai/v1/chat/completions', model: 'llama-3.3-70b-versatile' },
  {
    key: 'gemini' as const,
    url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    model: 'gemini-2.0-flash',
  },
];

export class LlmUnavailableError extends Error {
  constructor(message = 'Pilot AI is not available right now.') {
    super(message);
    this.name = 'LlmUnavailableError';
  }
}

export async function chat(
  messages: LlmMessage[],
  opts: { tools?: LlmTool[]; temperature?: number; maxTokens?: number } = {},
): Promise<LlmResult> {
  let lastError = 'No AI key is set. Add a Groq or Gemini key in Manage.';
  for (const p of PROVIDERS) {
    const { value: key } = await getSecret(p.key).catch(() => ({ value: null }));
    if (!key) continue;
    try {
      const res = await fetch(p.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: p.model,
          messages,
          temperature: opts.temperature ?? 0.2,
          max_tokens: opts.maxTokens ?? 800,
          ...(opts.tools?.length ? { tools: opts.tools, tool_choice: 'auto' } : {}),
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        lastError = `${p.key} answered ${res.status}`;
        continue;
      }
      const json = (await res.json()) as { choices?: Array<{ message?: LlmMessage }> };
      const message = json.choices?.[0]?.message;
      if (!message) {
        lastError = `${p.key} sent an empty answer`;
        continue;
      }
      return { message, model: p.model };
    } catch (err) {
      lastError = `${p.key}: ${err instanceof Error ? err.message : 'request failed'}`;
    }
  }
  throw new LlmUnavailableError(lastError);
}
