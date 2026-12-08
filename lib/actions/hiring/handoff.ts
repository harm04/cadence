'use server';

import { ctx, logEvent, requireAdmin, uuid } from './common';
import { fail, fromUnknownError, ok, type ActionResult } from '@/lib/actions/result';

export interface OnboardingPrefill {
  name: string;
  work_email: string | null;
  function: string | null;
  joining_date: string | null;
  checklist: { title: string; body: string }[];
}

/**
 * Hire to onboarding. Marks the candidate Hired and returns what to prefill in Manage > Team and which
 * checklist to follow. It never creates a sign-in: an Admin adds the member in Manage.
 */
export async function prepareOnboarding(applicationId: string): Promise<ActionResult<OnboardingPrefill>> {
  try {
    if (!uuid.safeParse(applicationId).success) return fail('Bad request.');
    const c = await ctx();
    requireAdmin(c.user, 'hand a hire over to onboarding');
    const { data: app } = await c.adb.from('applications').select('id, opening_id, status, candidates(full_name, email), job_openings(title)').eq('id', applicationId).maybeSingle();
    const a = app as unknown as { id: string; opening_id: string; status: string; candidates: { full_name: string; email: string | null }; job_openings: { title: string } } | null;
    if (!a) return fail('Candidate not found.');
    if (a.status === 'Rejected' || a.status === 'Withdrawn') return fail('This candidate is not active.');
    const { data: offer } = await c.adb.from('offer_letters').select('fields, status').eq('application_id', applicationId).eq('status', 'Accepted').order('version', { ascending: false }).limit(1).maybeSingle();
    if (!offer) return fail('Hand over only after the candidate accepts an offer.');
    if (a.status !== 'Hired') {
      const { data: stage } = await c.adb.from('opening_stages').select('id').eq('opening_id', a.opening_id).eq('kind', 'hired').maybeSingle();
      if (!stage) return fail('This opening has no Hired stage.');
      const now = new Date().toISOString();
      await c.adb.from('applications').update({ stage_id: stage.id, status: 'Hired', hired_at: now, stage_entered_at: now }).eq('id', applicationId);
      await logEvent(c, applicationId, 'stage_change', { to: stage.id, payload: { hired: true } });
    }
    const { data: list } = await c.adb.from('playbook_entries').select('title, body').eq('kind', 'checklist').order('sort_order');
    const f = offer.fields as { job_title?: string; joining_date?: string };
    await logEvent(c, applicationId, 'handoff_prepared');
    return ok({
      name: a.candidates.full_name,
      work_email: a.candidates.email,
      function: f.job_title ?? a.job_openings.title,
      joining_date: f.joining_date ?? null,
      checklist: (list ?? []) as { title: string; body: string }[],
    });
  } catch (err) {
    return fromUnknownError(err);
  }
}
