'use server';

import { z } from 'zod';
import { ctx, requireAdmin, settings, uuid } from './common';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from '@/lib/actions/result';
import { HiringError } from '@/lib/hiring/errors';

const openingInput = z.object({
  title: z.string().trim().min(1, 'Name the opening.').max(120),
  department_id: uuid.nullable().optional(),
  location: z.string().trim().max(120).nullable().optional(),
  employment_type: z.enum(['Full-time', 'Part-time', 'Intern', 'Contract']).nullable().optional(),
  hiring_manager_id: uuid.nullable().optional(),
  headcount: z.number().int().min(1).max(500).default(1),
  status: z.enum(['Draft', 'Open', 'On hold', 'Closed']).default('Open'),
  description: z.string().max(8000).nullable().optional(),
  salary_min: z.number().int().min(0).nullable().optional(),
  salary_max: z.number().int().min(0).nullable().optional(),
  interviewer_ids: z.array(uuid).max(50).default([]),
  coordinator_ids: z.array(uuid).max(50).default([]),
});

async function writeTeam(c: Awaited<ReturnType<typeof ctx>>, openingId: string, d: z.infer<typeof openingInput>) {
  await c.db.from('opening_team').delete().eq('opening_id', openingId);
  const rows = [
    ...(d.hiring_manager_id ? [{ opening_id: openingId, user_id: d.hiring_manager_id, role: 'hiring_manager' }] : []),
    ...d.interviewer_ids.map((u) => ({ opening_id: openingId, user_id: u, role: 'interviewer' })),
    ...d.coordinator_ids.map((u) => ({ opening_id: openingId, user_id: u, role: 'coordinator' })),
  ];
  if (rows.length) await c.db.from('opening_team').upsert(rows, { onConflict: 'opening_id,user_id,role', ignoreDuplicates: true });
}

export async function createOpening(input: z.input<typeof openingInput>): Promise<ActionResult<{ id: string }>> {
  try {
    const p = openingInput.safeParse(input);
    if (!p.success) return fromZodError(p.error);
    const c = await ctx();
    requireAdmin(c.user, 'create an opening');
    const d = p.data;
    if (d.salary_min != null && d.salary_max != null && d.salary_max < d.salary_min) return fail('The maximum salary is below the minimum.', { salary_max: 'Must be at least the minimum.' });
    const { interviewer_ids, coordinator_ids, salary_min, salary_max, ...row } = d;
    void interviewer_ids;
    void coordinator_ids;
    const { data, error } = await c.db.from('job_openings').insert({ ...row, created_by: c.user.id }).select('id').single();
    if (error) return fail('Could not create the opening. Try again.');
    if (salary_min != null || salary_max != null) await c.db.from('opening_comp').upsert({ opening_id: data.id, salary_min: salary_min ?? null, salary_max: salary_max ?? null }, { onConflict: 'opening_id' });
    const st = await settings(c.adb);
    const stages = (st.stage_template.length ? st.stage_template : [{ name: 'Applied', kind: 'applied' }, { name: 'Hired', kind: 'hired' }, { name: 'Rejected', kind: 'rejected' }]).map((s, i) => ({
      opening_id: data.id,
      name: s.name,
      kind: s.kind,
      sort_order: i + 1,
    }));
    await c.db.from('opening_stages').insert(stages);
    await writeTeam(c, data.id, d);
    return ok({ id: data.id as string });
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function updateOpening(id: string, input: z.input<typeof openingInput>): Promise<ActionResult<undefined>> {
  try {
    const p = openingInput.safeParse(input);
    if (!p.success || !uuid.safeParse(id).success) return p.success ? fail('Bad opening.') : fromZodError(p.error);
    const c = await ctx();
    requireAdmin(c.user, 'edit an opening');
    const { interviewer_ids, coordinator_ids, salary_min, salary_max, ...row } = p.data;
    void interviewer_ids;
    void coordinator_ids;
    if (salary_min != null && salary_max != null && salary_max < salary_min) return fail('The maximum salary is below the minimum.', { salary_max: 'Must be at least the minimum.' });
    await c.db.from('opening_comp').upsert({ opening_id: id, salary_min: salary_min ?? null, salary_max: salary_max ?? null }, { onConflict: 'opening_id' });
    const { error } = await c.db
      .from('job_openings')
      .update({ ...row, closed_at: row.status === 'Closed' ? new Date().toISOString() : null })
      .eq('id', id);
    if (error) return fail('Could not save the opening. Try again.');
    await writeTeam(c, id, p.data);
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const stagesInput = z.object({
  openingId: uuid,
  stages: z
    .array(
      z.object({
        id: uuid.optional(),
        name: z.string().trim().min(1, 'Name every stage.').max(60),
        kind: z.enum(['applied', 'screen', 'interview', 'offer', 'hired', 'rejected']),
        scorecard_template_id: uuid.nullable().optional(),
        sla_days: z.number().int().min(1).max(365).nullable().optional(),
      }),
    )
    .min(2)
    .max(20),
});

/** Saves the stage list in order. A stage that still holds candidates cannot be removed. */
export async function setStages(input: z.input<typeof stagesInput>): Promise<ActionResult<undefined>> {
  try {
    const p = stagesInput.safeParse(input);
    if (!p.success) return fromZodError(p.error);
    const c = await ctx();
    const { openingId, stages } = p.data;
    const names = new Set(stages.map((s) => s.name.toLowerCase()));
    if (names.size !== stages.length) return fail('Two stages have the same name.');
    for (const k of ['hired', 'rejected'] as const) if (!stages.some((s) => s.kind === k)) return fail(`Keep a ${k === 'hired' ? 'Hired' : 'Rejected'} stage.`);
    const { data: existing } = await c.db.from('opening_stages').select('id, name').eq('opening_id', openingId);
    const keep = new Set(stages.map((s) => s.id).filter(Boolean));
    for (const e of (existing ?? []) as { id: string; name: string }[]) {
      if (keep.has(e.id)) continue;
      const { count } = await c.db.from('applications').select('id', { count: 'exact', head: true }).eq('stage_id', e.id);
      if (count) return fail(`Move the ${count} candidate${count === 1 ? '' : 's'} out of "${e.name}" before removing it.`);
      const { count: ivs } = await c.adb.from('interviews').select('id', { count: 'exact', head: true }).eq('stage_id', e.id);
      if (ivs) return fail(`"${e.name}" has ${ivs} interview${ivs === 1 ? '' : 's'} on record, so it cannot be removed. Rename it instead.`);
      await c.db.from('opening_stages').delete().eq('id', e.id);
    }
    // Two passes so renamed or reordered rows never collide on the unique name.
    for (let i = 0; i < stages.length; i += 1) {
      const s = stages[i]!;
      if (s.id) await c.db.from('opening_stages').update({ name: `~${i}~${s.id}`, sort_order: 1000 + i }).eq('id', s.id).eq('opening_id', openingId);
    }
    for (let i = 0; i < stages.length; i += 1) {
      const s = stages[i]!;
      const row = { name: s.name, kind: s.kind, sort_order: i + 1, scorecard_template_id: s.scorecard_template_id ?? null, sla_days: s.sla_days ?? null };
      const r = s.id ? await c.db.from('opening_stages').update(row).eq('id', s.id).eq('opening_id', openingId) : await c.db.from('opening_stages').insert({ ...row, opening_id: openingId });
      if (r.error) throw new HiringError('Could not save the stages. Check that you may edit this opening.');
    }
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function closeOpening(id: string, closed: boolean): Promise<ActionResult<undefined>> {
  try {
    if (!uuid.safeParse(id).success) return fail('Bad opening.');
    const c = await ctx();
    requireAdmin(c.user, 'close an opening');
    const { error } = await c.db.from('job_openings').update({ status: closed ? 'Closed' : 'Open', closed_at: closed ? new Date().toISOString() : null }).eq('id', id);
    return error ? fail('Could not update the opening.') : ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}
