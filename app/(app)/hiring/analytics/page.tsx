import { requireHiring } from '@/lib/hiring/access';
import { PageHeader } from '@/components/shell/ShellContext';
import { HiringAnalytics, type AnalyticsData } from '@/components/hiring/HiringAnalytics';
import { funnel, rejectionReasons, sourceQuality, timeInStageDays, timeToHireDays, type AppRow, type EventRow, type StageRow } from '@/lib/hiring/analytics';

export const metadata = { title: 'Hiring analytics' };

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ opening?: string; range?: string }> }) {
  const sp = await searchParams;
  const { db, admin } = await requireHiring();
  const range = [30, 90, 180, 365].includes(Number(sp.range)) ? Number(sp.range) : 90;
  const since = new Date(Date.now() - range * 86_400_000).toISOString();
  const { data: ops } = await db.from('job_openings').select('id, title').order('created_at', { ascending: false });
  const openings = (ops ?? []) as { id: string; title: string }[];
  const openingId = sp.opening && openings.some((o) => o.id === sp.opening) ? sp.opening : null;
  let aq = db.from('applications').select('id, opening_id, stage_id, status, applied_at, hired_at, reject_reason, candidates(source)').gte('applied_at', since).limit(5000);
  if (openingId) aq = aq.eq('opening_id', openingId);
  const { data: raw } = await aq;
  const apps: AppRow[] = ((raw ?? []) as unknown as (Omit<AppRow, 'source'> & { candidates: { source: string | null } })[]).map(({ candidates, ...a }) => ({ ...a, source: candidates?.source ?? null }));
  const ids = apps.map((a) => a.id);
  const none = ['00000000-0000-0000-0000-000000000000'];
  const [{ data: st }, { data: ev }, { data: ivs }, { data: offs }, { data: people }] = await Promise.all([
    db.from('opening_stages').select('id, opening_id, name, kind, sort_order').in('opening_id', openingId ? [openingId] : openings.map((o) => o.id).concat(none)),
    db.from('application_events').select('application_id, kind, from_stage, to_stage, created_at').in('application_id', ids.length ? ids.slice(0, 1000) : none).limit(10000),
    db.from('interviews').select('application_id, starts_at, status, interview_panel(user_id)').gte('starts_at', since).neq('status', 'Cancelled').limit(5000),
    db.from('offer_letters').select('application_id, status').in('status', ['Sent', 'Accepted', 'Declined', 'Expired']).limit(5000),
    db.from('team_public').select('id, name'),
  ]);
  const stages = (st ?? []) as StageRow[];
  const interviewed = new Set(((ivs ?? []) as { application_id: string }[]).map((i) => i.application_id));
  const offered = new Set(((offs ?? []) as { application_id: string }[]).map((o) => o.application_id));
  const names = new Map(((people ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]));
  const load = new Map<string, number>();
  for (const i of (ivs ?? []) as { application_id: string; interview_panel: { user_id: string }[] }[]) {
    if (openingId && !ids.includes(i.application_id)) continue;
    for (const p of i.interview_panel) load.set(p.user_id, (load.get(p.user_id) ?? 0) + 1);
  }
  const ofl = ((offs ?? []) as { application_id: string; status: string }[]).filter((o) => !openingId || ids.includes(o.application_id));
  const accepted = ofl.filter((o) => o.status === 'Accepted').length;
  const declined = ofl.filter((o) => o.status === 'Declined').length;
  const data: AnalyticsData = {
    admin,
    openings,
    openingId,
    range,
    total: apps.length,
    funnel: openingId ? funnel(apps, stages, (ev ?? []) as EventRow[]) : [],
    timeToHire: timeToHireDays(apps),
    timeInStage: openingId ? timeInStageDays((ev ?? []) as EventRow[], stages, apps) : [],
    sources: sourceQuality(apps, stages, interviewed, offered),
    interviewerLoad: [...load].map(([id, count]) => ({ name: names.get(id) ?? 'Interviewer', count })).sort((a, b) => b.count - a.count),
    offers: { sent: ofl.length, accepted, declined, rate: accepted + declined ? Math.round((accepted / (accepted + declined)) * 100) : null },
    rejections: rejectionReasons(apps),
  };
  return (
    <>
      <PageHeader title="Hiring analytics" subtitle={`Last ${range} days`} />
      <HiringAnalytics d={data} />
    </>
  );
}
