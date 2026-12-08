import { normaliseOfferFields } from '@/lib/hiring/offer';
import { requireHiring } from '@/lib/hiring/access';
import { PageHeader } from '@/components/shell/ShellContext';
import { HiringOverview, type OverviewData } from '@/components/hiring/HiringOverview';

export const metadata = { title: 'Hiring' };

export default async function HiringPage() {
  const { user, db, admin, senderOk } = await requireHiring();
  const now = new Date();
  const [{ data: openings }, { data: counts }, { data: ivs }, { data: myPanel }, { data: offers }, { data: apps }] = await Promise.all([
    db.from('job_openings').select('id, title, status, hiring_manager_id, hiring_departments(name)').order('created_at', { ascending: false }),
    db.from('applications').select('opening_id').eq('status', 'Active'),
    db
      .from('interviews')
      .select('id, starts_at, timezone, applications(candidate_id, candidates(full_name), job_openings(title))')
      .in('status', ['Scheduled', 'Rescheduled'])
      .gte('starts_at', new Date(now.getTime() - 3_600_000).toISOString())
      .order('starts_at')
      .limit(8),
    db.from('interview_panel').select('interview_id, interviews(id, starts_at, status, opening_stages(name), applications(candidate_id, candidates(full_name)))').eq('user_id', user.id),
    admin ? db.from('offer_letters').select('id, fields, applications(candidate_id, candidates(full_name))').eq('status', 'Pending approval') : Promise.resolve({ data: [] }),
    admin ? db.from('applications').select('candidate_id, stage_entered_at, candidates(full_name), opening_stages(name, sla_days)').eq('status', 'Active') : Promise.resolve({ data: [] }),
  ]);
  const { data: mine } = await db.from('scorecards').select('interview_id, submitted_at').eq('interviewer_id', user.id);
  const submitted = new Set(((mine ?? []) as { interview_id: string; submitted_at: string | null }[]).filter((s) => s.submitted_at).map((s) => s.interview_id));
  const { data: users } = await db.from('team_public').select('id, name');
  const nameOf = new Map(((users ?? []) as { id: string; name: string }[]).map((u) => [u.id, u.name]));
  const active = new Map<string, number>();
  for (const r of (counts ?? []) as { opening_id: string }[]) active.set(r.opening_id, (active.get(r.opening_id) ?? 0) + 1);

  type Iv = { id: string; starts_at: string; timezone: string; applications: { candidate_id: string; candidates: { full_name: string }; job_openings: { title: string } } };
  const data: OverviewData = {
    admin,
    senderOk,
    openings: ((openings ?? []) as unknown as { id: string; title: string; status: string; hiring_manager_id: string | null; hiring_departments: { name: string } | null }[]).map((o) => ({
      id: o.id,
      title: o.title,
      status: o.status,
      department: o.hiring_departments?.name ?? null,
      active: active.get(o.id) ?? 0,
      managerName: o.hiring_manager_id ? (nameOf.get(o.hiring_manager_id) ?? null) : null,
    })),
    interviews: ((ivs ?? []) as unknown as Iv[]).map((i) => ({ id: i.id, when: i.starts_at, tz: i.timezone, candidate: i.applications.candidates.full_name, candidateId: i.applications.candidate_id, opening: i.applications.job_openings.title })),
    pendingScorecards: ((myPanel ?? []) as unknown as { interview_id: string; interviews: { id: string; starts_at: string; status: string; opening_stages: { name: string } | null; applications: { candidate_id: string; candidates: { full_name: string } } } }[])
      .filter((p) => p.interviews && new Date(p.interviews.starts_at) < now && p.interviews.status !== 'Cancelled' && !submitted.has(p.interview_id))
      .map((p) => ({ interviewId: p.interview_id, candidate: p.interviews.applications.candidates.full_name, candidateId: p.interviews.applications.candidate_id, when: p.interviews.starts_at, round: p.interviews.opening_stages?.name ?? 'Interview' })),
    pendingOffers: ((offers ?? []) as unknown as { id: string; fields: unknown; applications: { candidate_id: string; candidates: { full_name: string } } }[]).map((o) => ({ id: o.id, candidate: o.applications.candidates.full_name, candidateId: o.applications.candidate_id, title: normaliseOfferFields(o.fields).position ?? 'Offer' })),
    stale: ((apps ?? []) as unknown as { candidate_id: string; stage_entered_at: string; candidates: { full_name: string }; opening_stages: { name: string; sla_days: number | null } }[])
      .map((a) => ({ candidate: a.candidates.full_name, candidateId: a.candidate_id, stage: a.opening_stages.name, days: Math.floor((now.getTime() - new Date(a.stage_entered_at).getTime()) / 86_400_000), sla: a.opening_stages.sla_days }))
      .filter((a) => a.sla != null && a.days > a.sla)
      .slice(0, 8)
      .map(({ sla, ...rest }) => (void sla, rest)),
  };
  return (
    <>
      <PageHeader title="Hiring" subtitle="Openings, candidates and interviews" />
      <HiringOverview d={data} />
    </>
  );
}
