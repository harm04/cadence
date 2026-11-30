'use server';

import { z } from 'zod';
import { assertCan } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { setAdminApproval } from './tracker';
import { setMemberTaskApproval } from './weekly';
import { dbError, requireStaffAction } from './shared';
import { JOB_KEYS } from '@/lib/ops/schedule';
import { runJob } from '@/lib/jobs/run';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from './result';

/**
 * Today, Rules & blockers, Ops & playbook (spec 3.1, 3.8). Blockers: any
 * staff member adds, Admin edits and resolves. Rules and playbook: Admin edits.
 */

const uuid = z.string().uuid();

const approveInput = z.object({
  items: z
    .array(z.object({ kind: z.enum(['entry', 'own']), id: uuid }))
    .min(1, 'Select at least one task.')
    .max(100),
  value: z.enum(['Approved', 'Redo']).default('Approved'),
});

/** "Approve selected" on Today. Each item goes through the same action as the Tracker and Weekly tables. */
export async function approveItems(
  input: z.input<typeof approveInput>,
): Promise<ActionResult<{ done: number; failed: { id: string; error: string }[] }>> {
  try {
    const parsed = approveInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'tracker.setAdminApproval');
    const failed: { id: string; error: string }[] = [];
    let done = 0;
    for (const it of parsed.data.items) {
      const res =
        it.kind === 'entry'
          ? await setAdminApproval({ entryId: it.id, value: parsed.data.value })
          : await setMemberTaskApproval({ id: it.id, which: 'admin', value: parsed.data.value });
      if (res.ok) done += 1;
      else failed.push({ id: it.id, error: res.error });
    }
    return ok({ done, failed });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const blockerInput = z.object({
  clientId: uuid.nullable(),
  blockedBy: z.string().trim().min(2, 'Say what it is blocked by.').max(300),
  ownerId: uuid.nullable(),
});

export async function addBlocker(input: z.input<typeof blockerInput>): Promise<ActionResult<{ id: string }>> {
  try {
    const parsed = blockerInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'blockers.add');
    const supabase = await createClient();
    const { data, error } = await supabase
      .from('blockers')
      .insert({
        client_id: parsed.data.clientId,
        blocked_by: parsed.data.blockedBy,
        owner_id: parsed.data.ownerId ?? user.id,
        created_by: user.id,
      })
      .select('id')
      .single();
    if (error) return dbError(error);
    return ok({ id: data.id });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const blockerEdit = z.discriminatedUnion('field', [
  z.object({ id: uuid, field: z.literal('status'), value: z.enum(['Blocked', 'Waiting on client', 'Waiting on team', 'Handover']) }),
  z.object({ id: uuid, field: z.literal('blocked_by'), value: z.string().trim().min(2, 'Say what it is blocked by.').max(300) }),
  z.object({ id: uuid, field: z.literal('owner_id'), value: uuid.nullable() }),
  z.object({ id: uuid, field: z.literal('resolve'), value: z.boolean() }),
]);

export async function updateBlocker(input: z.input<typeof blockerEdit>): Promise<ActionResult> {
  try {
    const parsed = blockerEdit.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'blockers.edit');
    const supabase = await createClient();
    const d = parsed.data;
    const patch =
      d.field === 'resolve'
        ? { resolved_at: d.value ? new Date().toISOString() : null, status: d.value ? 'Resolved' : 'Blocked' }
        : d.field === 'status'
          ? { status: d.value }
          : d.field === 'blocked_by'
            ? { blocked_by: d.value }
            : { owner_id: d.value };
    const { error } = await supabase.from('blockers').update(patch).eq('id', d.id);
    if (error) return dbError(error);
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const entryInput = z.object({
  id: uuid.nullable(),
  kind: z.enum(['playbook', 'rule', 'checklist']),
  title: z.string().trim().min(2, 'Add a title.').max(120),
  body: z.string().trim().min(2, 'Add the text.').max(2000),
});

/** Add or edit a rule, checklist item or playbook entry (Admin). */
export async function savePlaybookEntry(input: z.input<typeof entryInput>): Promise<ActionResult<{ id: string }>> {
  try {
    const parsed = entryInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, parsed.data.kind === 'playbook' ? 'ops.edit' : 'rules.edit');
    const supabase = await createClient();
    const { id, kind, title, body } = parsed.data;
    if (id) {
      const { error } = await supabase.from('playbook_entries').update({ title, body }).eq('id', id);
      if (error) return dbError(error);
      return ok({ id });
    }
    const { data: last } = await supabase
      .from('playbook_entries')
      .select('sort_order')
      .eq('kind', kind)
      .order('sort_order', { ascending: false })
      .limit(1)
      .maybeSingle();
    const { data, error } = await supabase
      .from('playbook_entries')
      .insert({ kind, title, body, sort_order: Number(last?.sort_order ?? 0) + 1 })
      .select('id')
      .single();
    if (error) return dbError(error);
    return ok({ id: data.id });
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function deletePlaybookEntry(input: { id: string; kind: 'playbook' | 'rule' | 'checklist' }): Promise<ActionResult> {
  try {
    const parsed = z.object({ id: uuid, kind: z.enum(['playbook', 'rule', 'checklist']) }).safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, parsed.data.kind === 'playbook' ? 'ops.edit' : 'rules.edit');
    const supabase = await createClient();
    const { error, count } = await supabase.from('playbook_entries').delete({ count: 'exact' }).eq('id', parsed.data.id);
    if (error) return dbError(error);
    if (!count) return fail('That entry was already removed.');
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Ops page "Run now" (Admin). Skips the date guard, like ?force=1 on the cron route. */
export async function runJobNow(input: { job: string }): Promise<ActionResult<{ ok: boolean }>> {
  try {
    const parsed = z.object({ job: z.enum(JOB_KEYS) }).safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'ops.edit');
    const res = await runJob(parsed.data.job, new Date(), { force: true });
    if (!res.ok) return fail(typeof res.summary.error === 'string' ? `The job failed: ${res.summary.error}` : 'The job failed.');
    return ok({ ok: true });
  } catch (err) {
    return fromUnknownError(err);
  }
}
