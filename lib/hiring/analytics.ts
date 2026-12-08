export interface AppRow {
  id: string;
  opening_id: string;
  stage_id: string;
  status: string;
  source: string | null;
  applied_at: string;
  hired_at: string | null;
  reject_reason: string | null;
}
export interface StageRow {
  id: string;
  opening_id: string;
  name: string;
  kind: string;
  sort_order: number;
}
export interface EventRow {
  application_id: string;
  kind: string;
  from_stage: string | null;
  to_stage: string | null;
  created_at: string;
}

const DAY = 86_400_000;
export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Every application counts at each stage it reached (first stage up to its furthest stage, by order of the events and the current stage). */
export function funnel(apps: AppRow[], stages: StageRow[], events: EventRow[]) {
  const order = new Map(stages.map((s) => [s.id, s.sort_order]));
  const reached = new Map<string, Set<string>>();
  for (const a of apps) reached.set(a.id, new Set([a.stage_id]));
  for (const e of events) {
    if (e.kind !== 'stage_change') continue;
    const set = reached.get(e.application_id);
    if (set) {
      if (e.from_stage) set.add(e.from_stage);
      if (e.to_stage) set.add(e.to_stage);
    }
  }
  const rows = [...stages]
    .filter((s) => s.kind !== 'rejected')
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((s) => ({
      stage: s.name,
      kind: s.kind,
      count: [...reached.values()].filter((set) => [...set].some((id) => (order.get(id) ?? -1) >= s.sort_order && stages.find((x) => x.id === id)?.kind !== 'rejected')).length,
    }));
  return rows.map((r, i) => ({ ...r, conversion: i === 0 || !rows[i - 1]!.count ? null : Math.round((r.count / rows[i - 1]!.count) * 100) }));
}

export function timeToHireDays(apps: AppRow[]): number | null {
  return median(apps.filter((a) => a.hired_at).map((a) => (new Date(a.hired_at!).getTime() - new Date(a.applied_at).getTime()) / DAY));
}

/** Median days spent in each stage, from consecutive stage_change events. */
export function timeInStageDays(events: EventRow[], stages: StageRow[], apps: AppRow[]): { stage: string; days: number | null }[] {
  const byApp = new Map<string, EventRow[]>();
  for (const e of events) if (e.kind === 'stage_change') (byApp.get(e.application_id) ?? byApp.set(e.application_id, []).get(e.application_id)!).push(e);
  const spans = new Map<string, number[]>();
  const applied = new Map(apps.map((a) => [a.id, new Date(a.applied_at).getTime()]));
  for (const [id, list] of byApp) {
    list.sort((a, b) => a.created_at.localeCompare(b.created_at));
    let since = applied.get(id) ?? new Date(list[0]!.created_at).getTime();
    for (const e of list) {
      const t = new Date(e.created_at).getTime();
      if (e.from_stage) (spans.get(e.from_stage) ?? spans.set(e.from_stage, []).get(e.from_stage)!).push((t - since) / DAY);
      since = t;
    }
  }
  return stages.filter((s) => s.kind !== 'rejected').sort((a, b) => a.sort_order - b.sort_order).map((s) => ({ stage: s.name, days: median(spans.get(s.id) ?? []) }));
}

export function sourceQuality(apps: AppRow[], stages: StageRow[], reachedInterview: Set<string>, withOffer: Set<string>) {
  void stages;
  const by = new Map<string, { source: string; candidates: number; interviewed: number; offers: number; hires: number }>();
  for (const a of apps) {
    const k = a.source ?? 'Unknown';
    const r = by.get(k) ?? { source: k, candidates: 0, interviewed: 0, offers: 0, hires: 0 };
    r.candidates += 1;
    if (reachedInterview.has(a.id)) r.interviewed += 1;
    if (withOffer.has(a.id)) r.offers += 1;
    if (a.status === 'Hired') r.hires += 1;
    by.set(k, r);
  }
  return [...by.values()].sort((a, b) => b.candidates - a.candidates);
}

export function rejectionReasons(apps: AppRow[]): { reason: string; count: number }[] {
  const m = new Map<string, number>();
  for (const a of apps) if (a.status === 'Rejected') m.set(a.reject_reason?.trim() || 'No reason given', (m.get(a.reject_reason?.trim() || 'No reason given') ?? 0) + 1);
  return [...m].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);
}
