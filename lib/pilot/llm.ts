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

/** For tests: forget the model remembered after a fallback. */
export function resetDiscoveredModels(): void {
  discovered.clear();
}

export function modelsFor(key: LlmProviderKey): string[] {
  const p = PROVIDERS.find((x) => x.key === key)!;
  const override = (process.env[p.env] ?? '').trim();
  if (override) return [override];
  const found = discovered.get(key);
  return found ? [found, ...p.models.filter((m) => m !== found)] : p.models;
}

/**
 * Models from a list, best first. Gemini: "gemini-N-flash" by version, highest first (no lite, image,
 * audio, live or preview-only variants). Groq: chat models by `created`, newest first (no speech,
 * guard or embedding models). Pure, so it is tested.
 */
export function rankModels(key: LlmProviderKey, list: Array<{ id: string; created?: number }>): string[] {
  const ids = list.map((m) => ({ ...m, id: m.id.replace(/^models\//, '') }));
  if (key === 'gemini') {
    const found: Array<{ id: string; v: number[] }> = [];
    for (const m of ids) {
      const hit = /^gemini-(\d+(?:\.\d+)*)-flash$/.exec(m.id);
      if (hit) found.push({ id: m.id, v: hit[1]!.split('.').map(Number) });
    }
    found.sort((x, y) => {
      for (let i = 0; i < Math.max(x.v.length, y.v.length); i++) {
        const d = (y.v[i] ?? 0) - (x.v[i] ?? 0);
        if (d) return d;
      }
      return 0;
    });
    return found.map((f) => f.id);
  }
  return ids
    .filter((m) => !/whisper|guard|tts|orpheus|embed|playai|distil/i.test(m.id))
    .sort((x, y) => (y.created ?? 0) - (x.created ?? 0))
    .map((m) => m.id);
}

export function pickNewestModel(key: LlmProviderKey, list: Array<{ id: string; created?: number }>): string | null {
  return rankModels(key, list)[0] ?? null;
}

/** One call to the provider's models list. Never throws. */
async function listModels(key: LlmProviderKey, apiKey: string): Promise<string[]> {
  const p = PROVIDERS.find((x) => x.key === key)!;
  try {
    const res = await fetch(p.listUrl, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return [];
    const json = (await res.json().catch(() => ({}))) as { data?: Array<{ id: string; created?: number }> };
    return rankModels(key, json.data ?? []);
  } catch {
    return [];
  }
}

/** A slow provider hands over to the next one after this long (Pilot chat). */
export const CHAT_BUDGET_MS = 10_000;
/** The Test button gives up on a provider after this long. */
export const TEST_BUDGET_MS = 15_000;

/** Busy or failing provider: worth one more try, then the next model. */
const RETRYABLE = new Set([429, 500, 502, 503, 504]);
/** Wait before the single retry. Tests set it to 0. */
export const retry = { delayMs: 800 };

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
  timeoutMs = 20_000,
): Promise<{ status: number; message: LlmMessage | null; detail: string; timedOut?: boolean }> {
  const p = PROVIDERS.find((x) => x.key === key)!;
  let res: Response;
  try {
    res = await fetch(p.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, ...body }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) return { status: 0, message: null, detail: 'timeout', timedOut: true };
    throw err;
  }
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

export interface RunResult {
  message: LlmMessage | null;
  model: string;
  status: number;
  detail: string;
  /** True when the model came from the models list because the configured ones failed. */
  discovered: boolean;
  /** Every model tried, in order. */
  tried: string[];
  /** The provider did not answer within the time allowed. */
  timedOut?: boolean;
}

/**
 * Tries each model for a provider. A busy provider (429, 500, 502, 503, 504) gets one retry after a short
 * pause; a retired model (400, 404, 410) moves on at once. When the configured models run out and no
 * environment override is set, the provider's models list is read once and its newest matching
 * models are tried in turn. The model that worked is remembered for the life of the process.
 * Used by Pilot and by the Test button.
 */
export async function runProvider(key: LlmProviderKey, apiKey: string, body: Record<string, unknown>, opts: { budgetMs?: number } = {}): Promise<RunResult> {
  const deadline = Date.now() + (opts.budgetMs ?? 60_000);
  const left = () => deadline - Date.now();
  const p = PROVIDERS.find((x) => x.key === key)!;
  const pinned = Boolean((process.env[p.env] ?? '').trim());
  const queue = [...modelsFor(key)];
  const tried: string[] = [];
  let looked = false;
  let last: RunResult = { message: null, model: queue[0] ?? '', status: 0, detail: '', discovered: false, tried };
  while (queue.length) {
    const model = queue.shift()!;
    if (tried.includes(model)) continue;
    tried.push(model);
    if (left() < 1000) break;
    let r = await callProvider(key, apiKey, model, body, Math.min(20_000, left()));
    if (r.timedOut) return { ...r, message: null, model, discovered: false, tried, timedOut: true };
    if (!r.message && RETRYABLE.has(r.status) && left() > 2000) {
      console.error(`Pilot model busy, retrying once: provider=${key} model=${model} status=${r.status}`);
      await new Promise((res) => setTimeout(res, retry.delayMs));
      r = await callProvider(key, apiKey, model, body, Math.min(20_000, left()));
      if (r.timedOut) return { ...r, message: null, model, discovered: false, tried, timedOut: true };
    }
    last = { ...r, model, discovered: !p.models.includes(model), tried };
    if (r.message) {
      if (!p.models.includes(model) && !pinned && discovered.get(key) !== model) {
        discovered.set(key, model);
        console.error(`Pilot model discovered: provider=${key} model=${model}`);
      }
      return last;
    }
    console.error(`Pilot model call failed: provider=${key} model=${model} status=${r.status}${r.detail ? ` detail=${r.detail}` : ''}`);
    if (!RETIRED.has(r.status) && !RETRYABLE.has(r.status)) break;
    if (!queue.length && !looked && !pinned && left() > 3000) {
      looked = true;
      queue.push(...(await listModels(key, apiKey)).filter((m) => !tried.includes(m)).slice(0, 3));
    }
  }
  return last;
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
      }, { budgetMs: CHAT_BUDGET_MS });
      if (r.message) return { message: r.message, model: r.model };
      lastError = r.status === 200 ? `${p.key} sent an empty answer` : `${p.key} answered ${r.status}`;
    } catch (err) {
      lastError = `${p.key}: ${err instanceof Error ? err.message : 'request failed'}`;
      console.error(`Pilot model call failed: provider=${p.key} error=${err instanceof Error ? err.name : 'unknown'}`);
    }
  }
  throw new LlmUnavailableError(lastError, configured);
}
