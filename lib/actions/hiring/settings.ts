'use server';

import { z } from 'zod';
import { ctx, requireAdmin, uuid } from './common';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from '@/lib/actions/result';
import { unknownFields } from '@/lib/hiring/mergeFields';
import { defaultFor } from '@/lib/hiring/templateDefaults';

const BANNED = /[\u2013\u2014]/;
const noDash = (s: string) => !BANNED.test(s);

const settingsInput = z.object({
  retention_months: z.number().int().min(1).max(120),
  rejection_delay_hours: z.number().int().min(0).max(168),
  offer_validity_days: z.number().int().min(1).max(60),
});

export async function saveHiringSettings(raw: z.input<typeof settingsInput>): Promise<ActionResult<undefined>> {
  try {
    const p = settingsInput.safeParse(raw);
    if (!p.success) return fromZodError(p.error);
    const c = await ctx();
    requireAdmin(c.user, 'change hiring settings');
    const { error } = await c.adb.from('hiring_settings').update({ ...p.data, updated_by: c.user.id, updated_at: new Date().toISOString() }).eq('id', 1);
    return error ? fail('Could not save the settings.') : ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const templateInput = z.object({
  id: uuid.optional(),
  /** Only for a new custom template. A saved template keeps its kind. */
  name: z.string().trim().min(1, 'Name the template.').max(80),
  subject: z.string().trim().min(1, 'Add a subject.').max(300),
  heading: z.string().trim().max(120, 'Keep the heading under 120 characters.').optional().default(''),
  body: z.string().trim().min(1, 'Write the message.').max(20_000),
  button_label: z.string().trim().max(60).optional().default(''),
  button_link: z.enum(['offer_link', 'interview_link', '']).optional().default(''),
});

export async function saveEmailTemplate(raw: z.input<typeof templateInput>): Promise<ActionResult<{ id: string }>> {
  try {
    const p = templateInput.safeParse(raw);
    if (!p.success) return fromZodError(p.error);
    const c = await ctx();
    requireAdmin(c.user, 'edit email templates');
    const d = p.data;
    const unknown = [...new Set([...unknownFields(d.subject), ...unknownFields(d.body), ...unknownFields(d.heading), ...unknownFields(d.button_label)])];
    if (unknown.length) return fail(`Unknown merge fields: ${unknown.join(', ')}.`, { body: `Unknown: ${unknown.join(', ')}` });
    if (!noDash(d.subject) || !noDash(d.body) || !noDash(d.heading) || !noDash(d.button_label)) return fail('Use a hyphen, not a long dash.', { body: 'No long dashes.' });
    if (!!d.button_label !== !!d.button_link) return fail('A button needs both a label and a link. Fill in both or clear both.', { button_label: 'Add both a label and a link, or neither.' });
    const content = { subject: d.subject, heading: d.heading || null, body: d.body, button_label: d.button_label || null, button_link: d.button_link || null, updated_by: c.user.id, updated_at: new Date().toISOString() };
    if (d.id) {
      const { data: cur } = await c.adb.from('email_templates').select('id, system_key').eq('id', d.id).maybeSingle();
      if (!cur) return fail('That template no longer exists.');
      // Built-in templates keep their name, kind and key; only the content changes.
      const row = cur.system_key ? content : { ...content, name: d.name };
      const r = await c.adb.from('email_templates').update(row).eq('id', d.id).select('id').single();
      if (r.error?.code === '23505') return fail('A template with that name already exists.', { name: 'Already used.' });
      return r.error || !r.data ? fail('Could not save the template.') : ok({ id: r.data.id as string });
    }
    const r = await c.adb.from('email_templates').insert({ ...content, kind: 'custom', name: d.name }).select('id').single();
    if (r.error?.code === '23505') return fail('A template with that name already exists.', { name: 'Already used.' });
    return r.error || !r.data ? fail('Could not save the template.') : ok({ id: r.data.id as string });
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function deleteEmailTemplate(id: string): Promise<ActionResult<undefined>> {
  try {
    if (!uuid.safeParse(id).success) return fail('Bad request.');
    const c = await ctx();
    requireAdmin(c.user, 'delete email templates');
    const { data: cur } = await c.adb.from('email_templates').select('system_key').eq('id', id).maybeSingle();
    if (!cur) return fail('That template no longer exists.');
    if (cur.system_key) return fail('Built-in templates cannot be deleted. Use Reset to default instead.');
    const { error } = await c.adb.from('email_templates').delete().eq('id', id);
    return error ? fail('Could not delete the template.') : ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Copies the built-in wording from the code back into the row. */
export async function resetEmailTemplate(id: string): Promise<ActionResult<undefined>> {
  try {
    if (!uuid.safeParse(id).success) return fail('Bad request.');
    const c = await ctx();
    requireAdmin(c.user, 'reset email templates');
    const { data: cur } = await c.adb.from('email_templates').select('system_key').eq('id', id).maybeSingle();
    const d = cur?.system_key ? defaultFor(cur.system_key as string) : undefined;
    if (!d) return fail('Only built-in templates can be reset.');
    const { error } = await c.adb.from('email_templates').update({ subject: d.subject, heading: d.heading, body: d.body, button_label: d.button_label, button_link: d.button_link, description: d.description, updated_by: c.user.id, updated_at: new Date().toISOString() }).eq('id', id);
    return error ? fail('Could not reset the template.') : ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function addDepartment(name: string): Promise<ActionResult<{ id: string }>> {
  try {
    const p = z.string().trim().min(1, 'Name the department.').max(80).safeParse(name);
    if (!p.success) return fromZodError(p.error);
    const c = await ctx();
    requireAdmin(c.user, 'add a department');
    const { data, error } = await c.adb.from('hiring_departments').insert({ name: p.data }).select('id').single();
    if (error?.code === '23505') return fail('That department already exists.');
    return error || !data ? fail('Could not add the department.') : ok({ id: data.id as string });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const criteriaInput = z.object({
  id: uuid.optional(),
  name: z.string().trim().min(1, 'Name the scorecard.').max(80),
  criteria: z.array(z.object({ key: z.string().regex(/^[a-z0-9_]{1,40}$/), label: z.string().trim().min(1).max(60), description: z.string().max(200).optional(), weight: z.number().int().min(1).max(5) })).min(1).max(12),
});

export async function saveScorecardTemplate(raw: z.input<typeof criteriaInput>): Promise<ActionResult<{ id: string }>> {
  try {
    const p = criteriaInput.safeParse(raw);
    if (!p.success) return fromZodError(p.error);
    const c = await ctx();
    requireAdmin(c.user, 'edit scorecards');
    const row = { name: p.data.name, criteria: p.data.criteria };
    const r = p.data.id ? await c.adb.from('scorecard_templates').update(row).eq('id', p.data.id).select('id').single() : await c.adb.from('scorecard_templates').insert(row).select('id').single();
    return r.error || !r.data ? fail('Could not save the scorecard.') : ok({ id: r.data.id as string });
  } catch (err) {
    return fromUnknownError(err);
  }
}
