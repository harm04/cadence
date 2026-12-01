/**
 * Fuzzy name matching for Pilot (spec 7: "The server resolves names with
 * fuzzy matching"). Pure, so it is unit tested.
 */

export function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function lev(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length] ?? 0;
}

/** Similarity from 0 to 1 between a typed name and a candidate. */
export function similarity(query: string, candidate: string): number {
  const q = norm(query);
  const c = norm(candidate);
  if (!q || !c) return 0;
  if (q === c) return 1;
  const qs = q.replace(/ /g, '');
  const cs = c.replace(/ /g, '');
  if (qs === cs) return 0.98;
  const words = c.split(' ');
  const qWords = q.split(' ');
  const scores: number[] = [];
  // "Acme" for "ACME Restaurant", "Demo" for "Dr Demo's Clinic": every typed word is a word of the name.
  if (qWords.every((w) => words.includes(w))) scores.push(0.8 + 0.15 * (qs.length / cs.length));
  if (cs.startsWith(qs) || qs.startsWith(cs)) scores.push(0.9 * (Math.min(qs.length, cs.length) / Math.max(qs.length, cs.length)) + 0.08);
  else if (cs.includes(qs)) scores.push(0.75 * (qs.length / cs.length) + 0.15);
  const qt = new Set(qWords);
  const ct = new Set(words);
  const inter = [...qt].filter((t) => ct.has(t)).length;
  const jac = inter / new Set([...qt, ...ct]).size;
  const ratio = 1 - lev(qs, cs) / Math.max(qs.length, cs.length);
  scores.push(jac * 0.9, ratio * 0.85);
  return Math.max(...scores);
}

export interface Match<T> {
  item: T;
  score: number;
}

export type Resolution<T> = { kind: 'one'; item: T; score: number } | { kind: 'none' } | { kind: 'many'; options: T[] };

/** Best candidate for a name. Ties between different names are "many" so Pilot asks instead of guessing. */
export function resolveName<T>(
  query: string,
  items: readonly T[],
  names: (t: T) => string[],
  min = 0.62,
  /** Below this score, a tie is not a list of real partial matches: answer "none" instead of listing look-alikes. */
  minMany = 0,
): Resolution<T> {
  const scored: Match<T>[] = items
    .map((item) => ({ item, score: Math.max(0, ...names(item).map((n) => similarity(query, n))) }))
    .filter((m) => m.score >= min)
    .sort((a, b) => b.score - a.score);
  const top = scored[0];
  if (!top) return { kind: 'none' };
  const close = scored.filter((m) => top.score - m.score < 0.04);
  if (close.length > 1 && top.score < 1 && top.score < minMany) return { kind: 'none' };
  if (close.length > 1 && top.score < 1) return { kind: 'many', options: close.slice(0, 5).map((m) => m.item) };
  return { kind: 'one', item: top.item, score: top.score };
}

/**
 * Splits "Northshore Image Submission" into a client and a task: tries every
 * split point and keeps the one where both halves match best.
 */
export function splitClientTask(
  text: string,
  clientScore: (s: string) => number,
  taskScore: (s: string) => number,
): { client: string; task: string } | null {
  const words = text.trim().split(/\s+/);
  let best: { client: string; task: string; score: number } | null = null;
  for (let i = 1; i < words.length; i++) {
    const client = words.slice(0, i).join(' ');
    const task = words.slice(i).join(' ');
    const score = Math.min(clientScore(client), taskScore(task));
    if (!best || score > best.score) best = { client, task, score };
  }
  return best && best.score >= 0.6 ? { client: best.client, task: best.task } : null;
}

/**
 * Client lookup for Pilot. An exact name or code (ignoring case, spacing and
 * punctuation) always wins, and an archived exact match is returned as such so
 * Pilot can say so. Fuzzy matching only looks at active clients, and only lists
 * several when they genuinely partial-match (score 0.8 or more).
 */
export function resolveClient<T extends { name: string; code: string; archived?: boolean }>(query: string, items: readonly T[]): Resolution<T> {
  const q = norm(query).replace(/ /g, '');
  if (q) {
    const exact = items.filter((c) => norm(c.name).replace(/ /g, '') === q || norm(c.code).replace(/ /g, '') === q);
    const live = exact.filter((c) => !c.archived);
    const pool = live.length ? live : exact;
    if (pool.length === 1) return { kind: 'one', item: pool[0]!, score: 1 };
    if (pool.length > 1) return { kind: 'many', options: pool.slice(0, 5) };
  }
  return resolveName(query, items.filter((c) => !c.archived), (c) => [c.name, c.code], 0.62, 0.8);
}
