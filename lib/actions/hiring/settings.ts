'use server';

import { z } from 'zod';
import { ctx, requireAdmin, uuid } from './common';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from '@/lib/actions/result';
import { unknownFields } from '@/lib/hiring/mergeFields';
import { OFFER_FIELD_NAMES } from '@/lib/hiring/templates';

const BANNED = /[\u2013\u2014]/;
const noDash = (s: string) => !BANNED.test(s);

const settingsInput = z.object({
  company_name: z.string().trim().min(1, 'Add the company name.').max(120),
  retention_months: z.number().int().min(1).max(120),
  rejection_delay_hours: z.number().int().min(0).max(168),
  offer_validity_days: z.number().int().min(1).max(60),
  offer_template: z.string().min(20, 'The offer template is too short.').max(12_000),
});

export async function saveHiringSettings(raw: z.input<typeof settingsInput>): Promise<ActionResult<undefined>> {
  try {
    const p = settingsInput.safeParse(raw);
    if (!p.success) return fromZodError(p.error);
    const c = await ctx();
    requireAdmin(c.user, 'change hiring settings');
    const bad = unknownFields(p.data.offer_template).filter((f) => !OFFER_FIELD_NAMES.includes(f));
    if (bad.length) return fail(`The offer template uses unknown fields: ${bad.join(', ')}.`, { offer_template: `Unknown: ${bad.join(', ')}` });
    if (!noDash(p.data.offer_template)) return fail('Use a hyphen, not a long dash, in the offer template.', { offer_template: 'No long dashes.' });
    const { error } = await c.adb.from('hiring_settings').update({ ...p.data, updated_by: c.user.id, updated_at: new Date().toISOString() }).eq('id', 1);
    return error ? fail('Could not save the settings.') : ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const templateInput = z.object({
  id: uuid.optional(),
  kind: z.enum(['interview_invite', 'reschedule', 'rejection', 'offer', 'assignment', 'custom']),
  name: z.string().trim().min(1, 'Name the template.').max(80),
  subject: z.string().trim().min(1, 'Add a subject.').max(300),
  body: z.string().trim().min(1, 'Write the message.').max(20_000),
});

export async function saveEmailTemplate(raw: z.input<typeof templateInput>): Promise<ActionResult<{ id: string }>> {
  try {
    const p = templateInput.safeParse(raw);
    if (!p.success) return fromZodError(p.error);
    const c = await ctx();
    requireAdmin(c.user, 'edit email templates');
    const d = p.data;
    const unknown = [...new Set([...unknownFields(d.subject), ...unknownFields(d.body)])];
    if (unknown.length) return fail(`Unknown merge fields: ${unknown.join(', ')}.`, { body: `Unknown: ${unknown.join(', ')}` });
    if (!noDash(d.subject) || !noDash(d.body)) return fail('Use a hyphen, not a long dash.', { body: 'No long dashes.' });
    const row = { kind: d.kind, name: d.name, subject: d.subject, body: d.body, updated_by: c.user.id, updated_at: new Date().toISOString() };
    const r = d.id ? await c.adb.from('email_templates').update(row).eq('id', d.id).select('id').single() : await c.adb.from('email_templates').insert(row).select('id').single();
    if (r.error?.code === '23505') return fail('A template with that kind and name already exists.', { name: 'Already used.' });
    if (r.error || !r.data) return fail('Could not save the template.');
    return ok({ id: r.data.id as string });
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function deleteEmailTemplate(id: string): Promise<ActionResult<undefined>> {
  try {
    if (!uuid.safeParse(id).success) return fail('Bad request.');
    const c = await ctx();
    requireAdmin(c.user, 'delete email templates');
    const { error } = await c.adb.from('email_templates').delete().eq('id', id);
    return error ? fail('Could not delete. It is in use.') : ok(undefined);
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
