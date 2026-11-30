import type { ActionResult } from '@/lib/actions/result';
import type { EntryDetail } from './schema';

/** Loads one drawer through GET /api/tracker/entry (runs in parallel with saves). Browser only. */
export async function fetchEntryDetail(clientId: string, taskId: string): Promise<ActionResult<EntryDetail>> {
  try {
    const res = await fetch(`/api/tracker/entry?client=${encodeURIComponent(clientId)}&task=${encodeURIComponent(taskId)}`, {
      cache: 'no-store',
      headers: { accept: 'application/json' },
    });
    const body = (await res.json().catch(() => null)) as (EntryDetail & { error?: string }) | null;
    if (!res.ok || !body) return { ok: false, error: body?.error ?? 'Could not load this task. Try again.' };
    return { ok: true, data: body };
  } catch {
    return { ok: false, error: 'Could not reach the server. Check your connection and try again.' };
  }
}

/** Short-lived cache so a hovered cell opens instantly. Entries older than maxAge are ignored. */
export class DetailCache {
  private items = new Map<string, { at: number; detail: EntryDetail }>();
  private inflight = new Map<string, Promise<ActionResult<EntryDetail>>>();
  private gens = new Map<string, number>();
  constructor(private maxAgeMs = 15_000) {}

  static key(clientId: string, taskId: string): string {
    return `${clientId}:${taskId}`;
  }

  get(clientId: string, taskId: string): EntryDetail | null {
    const hit = this.items.get(DetailCache.key(clientId, taskId));
    return hit && Date.now() - hit.at < this.maxAgeMs ? hit.detail : null;
  }

  put(detail: EntryDetail): void {
    this.items.set(DetailCache.key(detail.client.id, detail.task.id), { at: Date.now(), detail });
  }

  /** Call when the cell changes: forgets it, and a fetch already running will not store its older copy. */
  drop(clientId: string, taskId: string): void {
    const k = DetailCache.key(clientId, taskId);
    this.items.delete(k);
    this.inflight.delete(k);
    this.gens.set(k, (this.gens.get(k) ?? 0) + 1);
  }

  /** Fetches once per cell at a time; concurrent callers share the request. */
  load(clientId: string, taskId: string): Promise<ActionResult<EntryDetail>> {
    const k = DetailCache.key(clientId, taskId);
    const running = this.inflight.get(k);
    if (running) return running;
    const gen = this.gens.get(k) ?? 0;
    const p = fetchEntryDetail(clientId, taskId).then((res) => {
      if (this.inflight.get(k) === p) this.inflight.delete(k);
      if (res.ok && (this.gens.get(k) ?? 0) === gen) this.put(res.data);
      return res;
    });
    this.inflight.set(k, p);
    return p;
  }
}
