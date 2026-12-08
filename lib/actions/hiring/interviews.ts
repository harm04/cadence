'use server';

import { z } from 'zod';
import { ctx, gate, logEvent, openingOfApplication, settings, uuid, type Ctx } from './common';
import { fromLine, whenText } from './emailCore';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from '@/lib/actions/result';
import { HiringError } from '@/lib/hiring/errors';
import { buildIcs } from '@/lib/hiring/ics';
import { loadBrand } from '@/lib/hiring/brand';
import { composeEmail } from '@/lib/hiring/compose';
import { renderEmail, type EmailBrand } from '@/lib/hiring/emailHtml';
import { loadSystemTemplate } from '@/lib/hiring/templateStore';
import { dispatchQueued } from '@/lib/hiring/queue';
import { mergeValues } from '@/lib/hiring/recipients';
import { loadSender } from '@/lib/hiring/sender';
import { assertSenderVerified } from '@/lib/hiring/senderGate';

const scheduleInput = z.object({
  applicationId: uuid,
  /** The interview round: an interview-kind stage of the candidate's opening. */
  stageId: uuid,
  startsAt: z.string().datetime({ offset: true, message: 'Pick a date and time.' }),
  durationMin: z.number().int().min(10).max(480).default(45),
  timezone: z.string().min(1).max(60).default('Asia/Kolkata'),
  mode: z.enum(['Video', 'Phone', 'In person']),
  locationOrLink: z.string().trim().min(1, 'Add a link, number or place.').max(400),
  panelUserIds: z.array(uuid).min(1, 'Add at least one interviewer.').max(10),
  sendInvites: z.boolean().default(true),
  /** Schedule even when someone already has an interview at that time. */
  force: z.boolean().default(false),
});

type ScheduleInput = z.infer<typeof scheduleInput>;

async function findConflicts(c: Ctx, d: ScheduleInput, candidateId: string, ignoreInterview?: string): Promise<string[]> {
  const start = new Date(d.startsAt).getTime();
  const end = start + d.durationMin * 60_000;
  const out: string[] = [];
  const overlaps = (iv: { starts_at: string; duration_min: number }) => {
    const s = new Date(iv.starts_at).getTime();
    return s < end && s + iv.duration_min * 60_000 > start;
  };
  const from = new Date(start - 12 * 3_600_000).toISOString();
  const to = new Date(end).toISOString();
  const { data: panel } = await c.adb.from('interview_panel').select('user_id, interview_id, interviews!inner(id, starts_at, duration_min, status), users_profile(name)').in('user_id', d.panelUserIds).gte('interviews.starts_at', from).lte('interviews.starts_at', to);
  for (const r of (panel ?? []) as unknown as { user_id: string; interviews: { id: string; starts_at: string; duration_min: number; status: string }; users_profile: { name: string } }[]) {
    if (r.interviews.id === ignoreInterview || !['Scheduled', 'Rescheduled'].includes(r.interviews.status)) continue;
    if (overlaps(r.interviews)) out.push(`${r.users_profile?.name ?? 'An interviewer'} already has an interview at that time.`);
  }
  const { data: mine } = await c.adb.from('interviews').select('id, starts_at, duration_min, status, applications!inner(candidate_id)').eq('applications.candidate_id', candidateId).gte('starts_at', from).lte('starts_at', to);
  for (const r of (mine ?? []) as unknown as { id: string; starts_at: string; duration_min: number; status: string }[]) {
    if (r.id === ignoreInterview || !['Scheduled', 'Rescheduled'].includes(r.status)) continue;
    if (overlaps(r)) out.push('The candidate already has an interview at that time.');
  }
  return [...new Set(out)];
}

async function mailInvites(c: Ctx, iv: { id: string; application_id: string; stage_id: string; starts_at: string; duration_min: number; timezone: string; location_or_link: string | null; ics_uid: string; sequence: number }, method: 'REQUEST' | 'CANCEL', kind: 'interview_invite' | 'reschedule' | 'cancel') {
  const sender = await loadSender(c.adb);
  assertSenderVerified(sender);
  const st = await settings(c.adb);
  const { data: app } = await c.db.from('applications').select('id, candidates(full_name, email, tags), job_openings(title)').eq('id', iv.application_id).maybeSingle();
  const a = app as unknown as { candidates: { full_name: string; email: string | null; tags: string[] }; job_openings: { title: string } } | null;
  if (!a) throw new HiringError('Candidate not found.');
  const { data: panel } = await c.adb.from('interview_panel').select('users_profile(name, work_email)').eq('interview_id', iv.id);
  const people = ((panel ?? []) as unknown as { users_profile: { name: string; work_email: string | null } }[]).map((p) => p.users_profile).filter((p) => p?.work_email);
  const when = whenText(iv.starts_at, iv.timezone);
  const { data: stg } = await c.adb.from('opening_stages').select('name').eq('id', iv.stage_id).maybeSingle();
  const round = (stg?.name as string | undefined) ?? 'Interview';
  const brand = await loadBrand(c.adb);
  const vals = mergeValues(
    { applicationId: iv.application_id, candidateName: a.candidates.full_name, email: a.candidates.email, tags: a.candidates.tags ?? [], status: 'Active', openingTitle: a.job_openings.title, interviewRound: round, interviewAt: when, interviewLink: iv.location_or_link },
    { companyName: st.company_name, senderName: sender.from_name || st.company_name },
  );
  const ics = () =>
    Buffer.from(
      buildIcs({
        uid: iv.ics_uid,
        sequence: iv.sequence,
        method,
        start: new Date(iv.starts_at),
        durationMin: iv.duration_min,
        summary: `${round}: ${a.candidates.full_name} for ${a.job_openings.title}`,
        description: `${round} for ${a.job_openings.title}`,
        location: iv.location_or_link ?? undefined,
        organizer: { email: String(sender.from_email), name: sender.from_name ?? undefined },
        attendees: [...(a.candidates.email ? [{ email: a.candidates.email, name: a.candidates.full_name }] : []), ...people.map((p) => ({ email: p.work_email as string, name: p.name }))],
      }),
    ).toString('base64');
  const rows: Record<string, unknown>[] = [];
  const base = { application_id: iv.application_id, from_email: fromLine(sender), status: 'Queued', sent_by: c.user.id, confirmed_at: new Date().toISOString(), attachments: [{ filename: 'invite.ics', content_b64: ics(), content_type: `text/calendar; charset=utf-8; method=${method}` }] };
  if (a.candidates.email && !(a.candidates.tags ?? []).includes('email-bounced')) {
    let subject: string;
    let body: string;
    let html: string;
    if (kind === 'cancel') {
      subject = `Cancelled: ${round} for ${a.job_openings.title}`;
      const text = `Hi ${vals.candidate_first_name},\n\nYour ${round} for ${a.job_openings.title} on ${when} is cancelled. We will be in touch about next steps.\n\nRegards,\n${vals.sender_name}`;
      const r = renderEmail({ subject, heading: 'Interview cancelled', body: text, brand });
      body = r.text;
      html = r.html;
    } else {
      const t = await loadSystemTemplate(c.adb, kind);
      const out = composeEmail(t, vals, brand);
      if (!out.ok) throw new HiringError(`The template uses a value that is empty: ${out.missing.join(', ')}.`);
      subject = out.subject;
      body = out.text;
      html = out.html;
    }
    rows.push({ ...base, to_email: a.candidates.email, subject, body_rendered: body, body_html: html });
  }
  for (const p of people) {
    const subject = `${kind === 'cancel' ? 'Cancelled' : kind === 'reschedule' ? 'Updated' : round}: ${a.candidates.full_name} for ${a.job_openings.title}`;
    const text = `${kind === 'cancel' ? 'This interview is cancelled.' : 'You are on the panel.'}\n\nCandidate: ${a.candidates.full_name}\nOpening: ${a.job_openings.title}\nRound: ${round}\nWhen: ${when}\nWhere: ${iv.location_or_link ?? ''}\n\nThe calendar invite is attached.`;
    const r = renderEmail({ subject, heading: kind === 'cancel' ? 'Interview cancelled' : 'Interview panel', body: text, brand: brand as EmailBrand });
    rows.push({ ...base, to_email: p.work_email, subject, body_rendered: r.text, body_html: r.html });
  }
  if (!rows.length) return 0;
  const { data, error } = await c.adb.from('email_sends').insert(rows).select('id');
  if (error) throw new HiringError('Could not queue the invites.');
  const sent = await dispatchQueued(c.adb, { ids: (data as { id: string }[]).map((d) => d.id) });
  return sent.sent;
}

export async function scheduleInterview(raw: z.input<typeof scheduleInput>): Promise<ActionResult<{ id: string | null; conflicts: string[]; invitesSent: number }>> {
  try {
    const p = scheduleInput.safeParse(raw);
    if (!p.success) return fromZodError(p.error);
    const d = p.data;
    if (new Date(d.startsAt).getTime() < Date.now() - 5 * 60_000) return fail('Pick a time in the future.', { startsAt: 'Pick a time in the future.' });
    const c = await ctx();
    const app = await openingOfApplication(c, d.applicationId);
    await gate(c, 'hiring.move', app.openingId);
    if (d.sendInvites) assertSenderVerified(await loadSender(c.adb));
    const { data: round } = await c.adb.from('opening_stages').select('id, kind, opening_id').eq('id', d.stageId).maybeSingle();
    if (!round || round.opening_id !== app.openingId || round.kind !== 'interview') return fail('Pick one of this opening\'s interview rounds.', { stageId: 'Pick an interview round.' });
    const conflicts = await findConflicts(c, d, app.candidateId);
    if (conflicts.length && !d.force) return ok({ id: null, conflicts, invitesSent: 0 });
    const uid = `${crypto.randomUUID()}@cadence-hiring`;
    const { data, error } = await c.db
      .from('interviews')
      .insert({ application_id: d.applicationId, stage_id: d.stageId, starts_at: d.startsAt, duration_min: d.durationMin, timezone: d.timezone, mode: d.mode, location_or_link: d.locationOrLink, ics_uid: uid, created_by: c.user.id })
      .select('id, application_id, stage_id, starts_at, duration_min, timezone, location_or_link, ics_uid, sequence')
      .single();
    if (error || !data) return fail('Could not schedule. Check that you may schedule on this opening.');
    await c.db.from('interview_panel').insert(d.panelUserIds.map((u) => ({ interview_id: data.id, user_id: u })));
    await logEvent(c, d.applicationId, 'interview_scheduled', { payload: { starts_at: d.startsAt } });
    const invitesSent = d.sendInvites ? await mailInvites(c, data, 'REQUEST', 'interview_invite') : 0;
    return ok({ id: data.id as string, conflicts, invitesSent });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const reschedInput = scheduleInput.omit({ applicationId: true, stageId: true, panelUserIds: true }).extend({ interviewId: uuid, panelUserIds: z.array(uuid).min(1).max(10).optional() });

/** Same invite, same UID, SEQUENCE up by one, so calendars update the existing event. */
export async function rescheduleInterview(raw: z.input<typeof reschedInput>): Promise<ActionResult<{ conflicts: string[]; invitesSent: number }>> {
  try {
    const p = reschedInput.safeParse(raw);
    if (!p.success) return fromZodError(p.error);
    const d = p.data;
    const c = await ctx();
    const { data: cur } = await c.db.from('interviews').select('id, application_id, sequence').eq('id', d.interviewId).maybeSingle();
    if (!cur) return fail('Interview not found or no access.');
    const app = await openingOfApplication(c, cur.application_id);
    await gate(c, 'hiring.move', app.openingId);
    if (d.sendInvites) assertSenderVerified(await loadSender(c.adb));
    let panel = d.panelUserIds;
    if (!panel) {
      const { data: pr } = await c.adb.from('interview_panel').select('user_id').eq('interview_id', d.interviewId);
      panel = ((pr ?? []) as { user_id: string }[]).map((r) => r.user_id);
    }
    const conflicts = await findConflicts(c, { ...d, applicationId: cur.application_id, panelUserIds: panel } as unknown as ScheduleInput, app.candidateId, d.interviewId);
    if (conflicts.length && !d.force) return ok({ conflicts, invitesSent: 0 });
    const { data, error } = await c.db
      .from('interviews')
      .update({ starts_at: d.startsAt, duration_min: d.durationMin, timezone: d.timezone, mode: d.mode, location_or_link: d.locationOrLink, sequence: cur.sequence + 1, status: 'Rescheduled' })
      .eq('id', d.interviewId)
      .select('id, application_id, stage_id, starts_at, duration_min, timezone, location_or_link, ics_uid, sequence')
      .single();
    if (error || !data) return fail('Could not reschedule.');
    if (d.panelUserIds) {
      await c.db.from('interview_panel').delete().eq('interview_id', d.interviewId);
      await c.db.from('interview_panel').insert(d.panelUserIds.map((u) => ({ interview_id: d.interviewId, user_id: u })));
    }
    await logEvent(c, cur.application_id, 'interview_rescheduled', { payload: { starts_at: d.startsAt } });
    const invitesSent = d.sendInvites ? await mailInvites(c, data, 'REQUEST', 'reschedule') : 0;
    return ok({ conflicts, invitesSent });
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function cancelInterview(interviewId: string, sendNotice: boolean): Promise<ActionResult<{ invitesSent: number }>> {
  try {
    if (!uuid.safeParse(interviewId).success) return fail('Bad request.');
    const c = await ctx();
    const { data: cur } = await c.db.from('interviews').select('id, application_id, sequence').eq('id', interviewId).maybeSingle();
    if (!cur) return fail('Interview not found or no access.');
    const app = await openingOfApplication(c, cur.application_id);
    await gate(c, 'hiring.move', app.openingId);
    if (sendNotice) assertSenderVerified(await loadSender(c.adb));
    const { data, error } = await c.db
      .from('interviews')
      .update({ status: 'Cancelled', sequence: cur.sequence + 1 })
      .eq('id', interviewId)
      .select('id, application_id, stage_id, starts_at, duration_min, timezone, location_or_link, ics_uid, sequence')
      .single();
    if (error || !data) return fail('Could not cancel.');
    await logEvent(c, cur.application_id, 'interview_cancelled');
    return ok({ invitesSent: sendNotice ? await mailInvites(c, data, 'CANCEL', 'cancel') : 0 });
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function markInterview(interviewId: string, status: 'Completed' | 'No show'): Promise<ActionResult<undefined>> {
  try {
    if (!uuid.safeParse(interviewId).success || !['Completed', 'No show'].includes(status)) return fail('Bad request.');
    const c = await ctx();
    const { data: cur } = await c.db.from('interviews').select('application_id').eq('id', interviewId).maybeSingle();
    if (!cur) return fail('Interview not found or no access.');
    await gate(c, 'hiring.move', (await openingOfApplication(c, cur.application_id)).openingId);
    const { error } = await c.db.from('interviews').update({ status }).eq('id', interviewId);
    if (error) return fail('Could not update the interview.');
    await logEvent(c, cur.application_id, status === 'No show' ? 'interview_no_show' : 'interview_completed');
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}
