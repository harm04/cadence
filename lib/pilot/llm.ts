import 'server-only';
import { getSecret } from '@/lib/settings';

/**
 * Pilot's model call (spec 7): Groq first, Gemini
 * as the fallback on an error or a rate limit. Both speak the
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
    listUrl: 'https://api.groq.com/openai/v1/models',
    env: 'GROQ_MODEL',
    models: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile'],
  },
  {
    key: 'gemini' as const,
    url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    listUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/models',
    env: 'GEMINI_MODEL',
    models: ['gemini-3.8-flash'],
  },
];

export type LlmProviderKey = (typeof PROVIDERS)[number]['key'];

/** Model found through the provider's models list after a 404, kept for the life of the server process. */
const discovered = new Map<LlmProviderKey, string>();

export function modelsFor(key: LlmProviderKey): string[] {
  const p = PROVIDERS.find((x) => x.key === key)!;
  const override = (process.env[p.env] ?? '').trim();
  if (override) return [override];
  const found = discovered.get(key);
  return found ? [found, ...p.models.filter((m) => m !== found)] : p.models;
}

/**
 * From a models list, the newest flash (Gemini) or chat (Groq) model. Pure, so it is tested.
 * Gemini: highest version among "gemini-N-flash" (no lite, image, audio, live or preview-only variants).
 * Groq: newest `created` among chat models (no speech, guard or embedding models).
 */
export function pickNewestModel(key: LlmProviderKey, list: Array<{ id: string; created?: number }>): string | null {
  const ids = list.map((m) => ({ ...m, id: m.id.replace(/^models\//, '') }));
  if (key === 'gemini') {
    let best: { id: string; v: number[] } | null = null;
    for (const m of ids) {
      const hit = /^gemini-(\d+(?:\.\d+)*)-flash$/.exec(m.id);
      if (!hit) continue;
      const v = hit[1]!.split('.').map(Number);
      const newer = !best || v.some((n, i) => (n ?? 0) !== (best!.v[i] ?? 0) && (n ?? 0) > (best!.v[i] ?? 0) && v.slice(0, i).every((x, j) => x === (best!.v[j] ?? 0)));
      if (newer) best = { id: m.id, v };
    }
    return best?.id ?? null;
  }
  const chatModels = ids.filter((m) => !/whisper|guard|tts|orpheus|embed|playai|distil/i.test(m.id));
  chatModels.sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
  return chatModels[0]?.id ?? null;
}

/** One call to the provider's models list; the newest match is cached and logged. Never throws. */
async function discoverModel(key: LlmProviderKey, apiKey: string): Promise<string | null> {
  const p = PROVIDERS.find((x) => x.key === key)!;
  try {
    const res = await fetch(p.listUrl, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    const json = (await res.json().catch(() => ({}))) as { data?: Array<{ id: string; created?: number }> };
    const id = pickNewestModel(key, json.data ?? []);
    if (id) {
      discovered.set(key, id);
      console.error(`Pilot model discovered: provider=${key} model=${id}`);
    }
    return id;
  } catch {
    return null;
  }
}

export interface RunResult {
  message: LlmMessage | null;
  model: string;
  status: number;
  detail: string;
  /** True when the model came from the models list after the configured one answered 404. */
  discovered: boolean;
}

/**
 * Tries each model for a provider. When one is retired (400, 404 or 410) and no
 * environment override is set, asks the provider's models list once and tries
 * the newest matching model. Used by Pilot and by the Test button.
 */
export async function runProvider(key: LlmProviderKey, apiKey: string, body: Record<string, unknown>): Promise<RunResult> {
  const p = PROVIDERS.find((x) => x.key === key)!;
  const pinned = Boolean((process.env[p.env] ?? '').trim());
  const queue = [...modelsFor(key)];
  const tried = new Set<string>();
  let looked = false;
  let last: RunResult = { message: null, model: queue[0] ?? '', status: 0, detail: '', discovered: false };
  while (queue.length) {
    const model = queue.shift()!;
    if (tried.has(model)) continue;
    tried.add(model);
    const r = await callProvider(key, apiKey, model, body);
    last = { ...r, model, discovered: discovered.get(key) === model && !p.models.includes(model) };
    if (r.message) return last;
    console.error(`Pilot model call failed: provider=${key} model=${model} status=${r.status}${r.detail ? ` detail=${r.detail}` : ''}`);
    if (!RETIRED.has(r.status)) break;
    if (!queue.length && !looked && !pinned) {
      looked = true;
      const id = await discoverModel(key, apiKey);
      if (id && !tried.has(id)) queue.push(id);
    }
  }
  return last;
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
    try {
      const r = await runProvider(p.key, key, {
        messages,
        temperature: opts.temperature ?? 0.2,
        max_tokens: opts.maxTokens ?? 800,
        ...(opts.tools?.length ? { tools: opts.tools, tool_choice: 'auto' } : {}),
      });
      if (r.message) return { message: r.message, model: r.model };
      lastError = r.status === 200 ? `${p.key} sent an empty answer` : `${p.key} answered ${r.status}`;
    } catch (err) {
      lastError = `${p.key}: ${err instanceof Error ? err.message : 'request failed'}`;
      console.error(`Pilot model call failed: provider=${p.key} error=${err instanceof Error ? err.name : 'unknown'}`);
    }
  }
  throw new LlmUnavailableError(lastError, configured);
}
