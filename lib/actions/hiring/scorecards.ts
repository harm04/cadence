'use server';

import { z } from 'zod';
import { ctx, uuid } from './common';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from '@/lib/actions/result';
import { scorecardComplete, type Criterion } from '@/lib/hiring/scoring';

const input = z.object({
  interviewId: uuid,
  ratings: z.record(z.string().max(60), z.number().int().min(1).max(4)).default({}),
  recommendation: z.enum(['Strong no', 'No', 'Yes', 'Strong yes']).nullable().optional(),
  strengths: z.string().max(4000).nullable().optional(),
  concerns: z.string().max(4000).nullable().optional(),
});

async function criteriaFor(c: Awaited<ReturnType<typeof ctx>>, interviewId: string): Promise<Criterion[]> {
  const { data: iv } = await c.db.from('interviews').select('stage_id, application_id').eq('id', interviewId).maybeSingle();
  if (!iv) return [];
  let tplId: string | null = null;
  if (iv.stage_id) {
    const { data: st } = await c.db.from('opening_stages').select('scorecard_template_id').eq('id', iv.stage_id).maybeSingle();
    tplId = (st?.scorecard_template_id as string | null) ?? null;
  }
  const q = tplId ? c.db.from('scorecard_templates').select('criteria').eq('id', tplId) : c.db.from('scorecard_templates').select('criteria').order('name').limit(1);
  const { data: t } = await q.maybeSingle();
  return ((t?.criteria as Criterion[] | undefined) ?? []);
}

/** The interview's criteria, for the scorecard form. */
export async function getScorecardForm(interviewId: string): Promise<ActionResult<{ criteria: Criterion[]; mine: { ratings: Record<string, number>; recommendation: string | null; strengths: string | null; concerns: string | null; submitted_at: string | null } | null }>> {
  try {
    if (!uuid.safeParse(interviewId).success) return fail('Bad request.');
    const c = await ctx();
    const criteria = await criteriaFor(c, interviewId);
    const { data } = await c.db.from('scorecards').select('ratings, recommendation, strengths, concerns, submitted_at').eq('interview_id', interviewId).eq('interviewer_id', c.user.id).maybeSingle();
    return ok({ criteria, mine: (data as never) ?? null });
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Autosave: keeps a draft. Does nothing once submitted. */
export async function saveScorecardDraft(raw: z.input<typeof input>): Promise<ActionResult<undefined>> {
  try {
    const p = input.safeParse(raw);
    if (!p.success) return fromZodError(p.error);
    const c = await ctx();
    const d = p.data;
    const { data: existing } = await c.db.from('scorecards').select('id, submitted_at').eq('interview_id', d.interviewId).eq('interviewer_id', c.user.id).maybeSingle();
    if (existing?.submitted_at) return fail('This scorecard is submitted and locked.');
    const row = { interview_id: d.interviewId, interviewer_id: c.user.id, ratings: d.ratings, recommendation: d.recommendation ?? null, strengths: d.strengths ?? null, concerns: d.concerns ?? null };
    const r = await c.db.from('scorecards').upsert(row, { onConflict: 'interview_id,interviewer_id' });
    return r.error ? fail('Could not save the draft. You may not be on this interview panel.') : ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Submit locks the scorecard. Every criterion and a recommendation are needed. */
export async function submitScorecard(raw: z.input<typeof input>): Promise<ActionResult<undefined>> {
  try {
    const p = input.safeParse(raw);
    if (!p.success) return fromZodError(p.error);
    const c = await ctx();
    const d = p.data;
    const criteria = await criteriaFor(c, d.interviewId);
    const problem = scorecardComplete(d.ratings, criteria, d.recommendation ?? null);
    if (problem) return fail(problem);
    const { data: existing } = await c.db.from('scorecards').select('submitted_at').eq('interview_id', d.interviewId).eq('interviewer_id', c.user.id).maybeSingle();
    if (existing?.submitted_at) return fail('This scorecard is already submitted.');
    const row = { interview_id: d.interviewId, interviewer_id: c.user.id, ratings: d.ratings, recommendation: d.recommendation, strengths: d.strengths ?? null, concerns: d.concerns ?? null, submitted_at: new Date().toISOString() };
    const r = await c.db.from('scorecards').upsert(row, { onConflict: 'interview_id,interviewer_id' });
    return r.error ? fail('Could not submit. You may not be on this interview panel.') : ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}
