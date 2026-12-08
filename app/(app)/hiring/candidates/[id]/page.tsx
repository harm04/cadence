import { notFound } from 'next/navigation';
import { requireHiring } from '@/lib/hiring/access';
import { PageHeader } from '@/components/shell/ShellContext';
import { CandidateProfile, type ProfileData } from '@/components/hiring/CandidateProfile';
import type { OfferVersion } from '@/components/hiring/OfferBuilder';
import { createAdminClient } from '@/lib/supabase/admin';
import { hdb } from '@/lib/hiring/db';
import { addDaysIso, todayIst } from '@/lib/hiring/offerFormat';
import { loadOfferSettings, missingOfferItems } from '@/lib/hiring/offerSettings';
import { weightedScore, type Criterion } from '@/lib/hiring/scoring';

export const metadata = { title: 'Candidate' };

export default async function CandidatePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { user, db, admin, senderOk } = await requireHiring();
  const { data: c } = await db.from('candidates_safe').select('*').eq('id', id).maybeSingle();
  if (!c) notFound();
  const { data: apps } = await db.from('applications').select('id, opening_id, stage_id, status, applied_at, reject_reason, job_openings(title, location), opening_stages(name)').eq('candidate_id', id).order('applied_at', { ascending: false });
  const appRows = (apps ?? []) as unknown as { id: string; opening_id: string; stage_id: string; status: string; applied_at: string; reject_reason: string | null; job_openings: { title: string; location: string | null }; opening_stages: { name: string } }[];
  const appIds = appRows.map((a) => a.id);
  const openingIds = [...new Set(appRows.map((a) => a.opening_id))];
  const none = ['00000000-0000-0000-0000-000000000000'];
  const [{ data: team }, { data: ivs }, { data: emails }, { data: notes }, { data: offers }, { data: events }, { data: people }, { data: tpl }, { data: st }, { data: tmpls }] = await Promise.all([
    db.from('opening_team').select('opening_id, role').eq('user_id', user.id).in('opening_id', openingIds.length ? openingIds : none),
    db.from('interviews').select('id, application_id, stage_id, starts_at, duration_min, timezone, mode, location_or_link, status, interview_panel(user_id)').in('application_id', appIds.length ? appIds : none).order('starts_at', { ascending: false }),
    db.from('email_sends').select('id, subject, to_email, status, created_at, send_after').in('application_id', appIds.length ? appIds : none).order('created_at', { ascending: false }).limit(100),
    db.from('candidate_notes').select('id, body, visibility, author_id, created_at').eq('candidate_id', id).order('created_at', { ascending: false }),
    db.from('offer_letters').select('id, application_id, version, status, fields, sent_at, responded_at, decline_reason').in('application_id', appIds.length ? appIds : none).order('version', { ascending: false }),
    db.from('application_events').select('id, kind, created_at, actor_id, from_stage, to_stage, payload').in('application_id', appIds.length ? appIds : none).order('created_at', { ascending: false }).limit(200),
    db.from('team_public').select('id, name, is_active').order('name'),
    db.from('email_templates').select('subject, body, heading, button_label, button_link').eq('system_key', 'interview_invite').maybeSingle(),
    db.from('hiring_settings').select('company_name, offer_validity_days').eq('id', 1).maybeSingle(),
    db.from('scorecard_templates').select('criteria').order('name'),
  ]);
  // Offer letter settings are Admin-only rows; only derived defaults and the missing list reach the page.
  const os = await loadOfferSettings(hdb(createAdminClient()));
  const today = todayIst();
  const nameOf = new Map(((people ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]));
  const roles = (o: string) => {
    const r = ((team ?? []) as { opening_id: string; role: string }[]).filter((t) => t.opening_id === o).map((t) => t.role);
    return admin || r.includes('hiring_manager') ? 'hiring_manager' : r.includes('coordinator') ? 'coordinator' : r.includes('interviewer') ? 'interviewer' : null;
  };
  const ivRows = (ivs ?? []) as unknown as { id: string; application_id: string; stage_id: string | null; starts_at: string; duration_min: number; timezone: string; mode: 'Video' | 'Phone' | 'In person' | null; location_or_link: string | null; status: string; interview_panel: { user_id: string }[] }[];
  const ivIds = ivRows.map((i) => i.id);
  const { data: cards } = await db.from('scorecards').select('id, interview_id, interviewer_id, ratings, recommendation, strengths, concerns, submitted_at').in('interview_id', ivIds.length ? ivIds : none);
  const cardRows = (cards ?? []) as { id: string; interview_id: string; interviewer_id: string; ratings: Record<string, number>; recommendation: string | null; strengths: string | null; concerns: string | null; submitted_at: string | null }[];
  const allCriteria: Criterion[] = ((tmpls ?? []) as { criteria: Criterion[] }[]).flatMap((t) => t.criteria);
  const stageName = new Map<string, string>();
  const { data: stRows } = await db.from('opening_stages').select('id, name, kind, opening_id, sort_order').in('opening_id', openingIds.length ? openingIds : none).order('sort_order');
  const stageRows = (stRows ?? []) as { id: string; name: string; kind: string; opening_id: string; sort_order: number }[];
  for (const s of stageRows) stageName.set(s.id, s.name);

  const offersBy: Record<string, OfferVersion[]> = {};
  for (const o of (offers ?? []) as unknown as (OfferVersion & { application_id: string })[]) (offersBy[o.application_id] ??= []).push(o);

  const data: ProfileData = {
    candidate: { ...c, hasResume: !!c.resume_path, tags: c.tags ?? [] },
    applications: appRows.map((a) => ({ id: a.id, openingId: a.opening_id, openingTitle: a.job_openings.title, openingLocation: a.job_openings.location, stageId: a.stage_id, stageName: a.opening_stages.name, status: a.status, role: roles(a.opening_id), appliedAt: a.applied_at, rejectReason: a.reject_reason })),
    interviews: ivRows.map((i) => ({
      id: i.id,
      applicationId: i.application_id,
      stageId: i.stage_id,
      roundName: i.stage_id ? (stageName.get(i.stage_id) ?? null) : null,
      startsAt: i.starts_at,
      durationMin: i.duration_min,
      timezone: i.timezone,
      mode: i.mode,
      locationOrLink: i.location_or_link,
      status: i.status,
      panel: i.interview_panel.map((p) => ({ id: p.user_id, name: nameOf.get(p.user_id) ?? 'Interviewer' })),
      onPanel: i.interview_panel.some((p) => p.user_id === user.id),
      mineSubmitted: cardRows.some((s) => s.interview_id === i.id && s.interviewer_id === user.id && s.submitted_at),
    })),
    rounds: stageRows.filter((x) => x.kind === 'interview').map((x) => ({ id: x.id, name: x.name, openingId: x.opening_id })),
    scorecards: cardRows.map((s) => ({ id: s.id, interviewId: s.interview_id, interviewer: nameOf.get(s.interviewer_id) ?? 'Interviewer', ratings: s.ratings, recommendation: s.recommendation, strengths: s.strengths, concerns: s.concerns, submittedAt: s.submitted_at, score: weightedScore(s.ratings, allCriteria.filter((k, i, a) => a.findIndex((x) => x.key === k.key) === i)) })),
    emails: ((emails ?? []) as { id: string; subject: string; to_email: string; status: string; created_at: string; send_after: string | null }[]).map((e) => ({ id: e.id, subject: e.subject, to: e.to_email, status: e.status, at: e.created_at, sendAfter: e.send_after })),
    notes: ((notes ?? []) as { id: string; body: string; visibility: string; author_id: string; created_at: string }[]).map((n) => ({ id: n.id, body: n.body, visibility: n.visibility, author: nameOf.get(n.author_id) ?? 'Team member', at: n.created_at })),
    offers: offersBy,
    events: ((events ?? []) as { id: number; kind: string; created_at: string; actor_id: string | null; from_stage: string | null; to_stage: string | null; payload: Record<string, unknown> | null }[]).map((e) => ({
      id: e.id,
      kind: e.kind,
      at: e.created_at,
      actor: e.actor_id ? (nameOf.get(e.actor_id) ?? '') : 'System',
      detail: e.kind === 'stage_change' ? (e.payload?.reason ? `Rejected: ${e.payload.reason as string}` : `Moved to ${stageName.get(e.to_stage ?? '') ?? '?'}${e.from_stage ? ` from ${stageName.get(e.from_stage) ?? '?'}` : ''}`) : e.kind.replace(/_/g, ' '),
    })),
    people: ((people ?? []) as { id: string; name: string; is_active: boolean }[]).filter((p) => p.is_active),
    inviteTemplate: tpl ?? null,
    companyName: st?.company_name ?? 'Our company',
    validityDays: st?.offer_validity_days ?? 7,
    offerDefaults: { comp_label: os.default_comp_label, working_days_hours: os.default_working_days_hours ?? '', probation_months: os.default_probation_months, notice_days: os.default_notice_days, acceptance_days: os.default_acceptance_days, signatory_name: os.signatory_name ?? '', signatory_title: os.signatory_title ?? '', today, expiry: addDaysIso(today, st?.offer_validity_days ?? 7) },
    offerMissing: missingOfferItems(os),
    senderOk,
    admin,
    canSeeComp: admin || appRows.some((a) => roles(a.opening_id) === 'hiring_manager'),
    initialTab: sp.tab ?? 'overview',
  };
  return (
    <>
      <PageHeader title={c.full_name} subtitle={[c.current_title, c.current_company].filter(Boolean).join(' at ')} />
      <CandidateProfile d={data} />
    </>
  );
}
