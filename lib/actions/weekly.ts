'use server';

import { z } from 'zod';
import { assertCan, type EvidenceTarget } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { assignedProjectsSchema, weeklyTableSchema, type AssignedProject, type WeeklyTable } from '@/lib/weekly/schema';
import { dbError, insertCheckedLink, loadEntryRef, requireStaffAction, type Supabase } from './shared';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from './result';

/**
 * Weekly tables (spec 3.3). Every action validates input with zod, checks
 * lib/auth/permissions.ts, then writes with the user's session so RLS checks
 * the same rule again.
 */

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date.');

const tableInput = z.object({ memberIds: z.array(uuid).min(1).max(10), month: isoDate });

export async function loadWeeklyTable(input: z.input<typeof tableInput>): Promise<ActionResult<WeeklyTable>> {
  try {
    const parsed = tableInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'weekly.view', { memberIds: parsed.data.memberIds });
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('weekly_table', { p_member_ids: parsed.data.memberIds, p_month: parsed.data.month });
    if (error) return dbError(error);
    return ok(weeklyTableSchema.parse(data));
  } catch (err) {
    return fromUnknownError(err);
  }
}

const countsInput = z.object({ month: isoDate, groups: z.array(z.object({ slug: z.string().max(80), memberIds: z.array(uuid).min(1).max(10) })).max(30) });

/**
 * Row counts for the tab strip (QA round 2, item 8). They load after the page
 * shows, so opening a person's table no longer waits for every other tab.
 */
export async function loadWeeklyCounts(input: z.input<typeof countsInput>): Promise<ActionResult<Record<string, number>>> {
  try {
    const parsed = countsInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'weekly.viewAll');
    const supabase = await createClient();
    const results = await Promise.all(
      parsed.data.groups.map((g) => supabase.rpc('weekly_table', { p_member_ids: g.memberIds, p_month: parsed.data.month })),
    );
    const out: Record<string, number> = {};
    for (const [i, g] of parsed.data.groups.entries()) {
      const r = results[i];
      if (!r || r.error) continue;
      const t = weeklyTableSchema.parse(r.data);
      out[g.slug] = t.entries.length + t.own.length;
    }
    return ok(out);
  } catch (err) {
    return fromUnknownError(err);
  }
}

async function loadMemberTask(supabase: Supabase, id: string) {
  const { data } = await supabase.from('member_tasks').select('id, owner_id, client_id').eq('id', id).maybeSingle();
  return data ? { id: data.id, ownerId: data.owner_id, clientId: data.client_id } : null;
}

const addTaskInput = z.object({
  ownerId: uuid,
  clientId: uuid.nullable(),
  title: z.string().trim().min(1, 'Name the task.').max(200, 'Keep the task name under 200 characters.'),
  due: isoDate,
});

/** "+ Add task" (Admin, any tab) and "+ Add my task" (a member, own tab only). */
export async function addMemberTask(input: z.input<typeof addTaskInput>): Promise<ActionResult<{ id: string }>> {
  try {
    const parsed = addTaskInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'weekly.addTask', { memberIds: [parsed.data.ownerId] });
    const supabase = await createClient();
    if (parsed.data.clientId && user.role !== 'admin') {
      const { data: a } = await supabase
        .from('client_assignments')
        .select('client_id')
        .eq('client_id', parsed.data.clientId)
        .eq('user_id', parsed.data.ownerId)
        .maybeSingle();
      if (!a) return fail('That client is not assigned to you.', { clientId: 'Pick one of your assigned clients.' });
    }
    const { data, error } = await supabase
      .from('member_tasks')
      .insert({ owner_id: parsed.data.ownerId, client_id: parsed.data.clientId, title: parsed.data.title, due_date: parsed.data.due })
      .select('id')
      .single();
    if (error) return dbError(error);
    return ok({ id: data.id });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const editTaskInput = z.object({
  id: uuid,
  title: z.string().trim().min(1, 'Name the task.').max(200).optional(),
  due: isoDate.optional(),
});

export async function updateMemberTask(input: z.input<typeof editTaskInput>): Promise<ActionResult<undefined>> {
  try {
    const parsed = editTaskInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    const supabase = await createClient();
    const task = await loadMemberTask(supabase, parsed.data.id);
    if (!task) return fail('That task was already removed.');
    assertCan(user, 'weekly.editMemberTask', task);
    const patch: { title?: string; due_date?: string } = {};
    if (parsed.data.title !== undefined) patch.title = parsed.data.title;
    if (parsed.data.due !== undefined) patch.due_date = parsed.data.due;
    const { error } = await supabase.from('member_tasks').update(patch).eq('id', task.id);
    if (error) return dbError(error);
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const idInput = z.object({ id: uuid });

export async function deleteMemberTask(input: z.input<typeof idInput>): Promise<ActionResult<undefined>> {
  try {
    const parsed = idInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    const supabase = await createClient();
    const task = await loadMemberTask(supabase, parsed.data.id);
    if (!task) return fail('That task was already removed.');
    assertCan(user, 'weekly.editMemberTask', task);
    const { error } = await supabase.from('member_tasks').delete().eq('id', task.id);
    if (error) return dbError(error);
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const approvalInput = z.discriminatedUnion('which', [
  z.object({ id: uuid, which: z.literal('lead'), value: z.enum(['Pending', 'Approved', 'Redo']).nullable() }),
  z.object({ id: uuid, which: z.literal('admin'), value: z.enum(['Approved', 'Redo']).nullable() }),
]);

/** Approvals on a member's own task: Lead (via RPC) and Admin. */
export async function setMemberTaskApproval(input: z.input<typeof approvalInput>): Promise<ActionResult<undefined>> {
  try {
    const parsed = approvalInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    const supabase = await createClient();
    const task = await loadMemberTask(supabase, parsed.data.id);
    if (!task) return fail('That task was already removed.');
    if (parsed.data.which === 'lead') {
      assertCan(user, 'weekly.setLeadApproval', task);
      const { error } = await supabase.rpc('set_member_task_lead_approval', { p_task_id: task.id, p_value: parsed.data.value });
      if (error) return dbError(error);
    } else {
      assertCan(user, 'weekly.setAdminApproval', task);
      const { error } = await supabase.from('member_tasks').update({ admin_approval: parsed.data.value }).eq('id', task.id);
      if (error) return dbError(error);
    }
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const linkInput = z.object({
  target: z.object({ kind: z.enum(['entry', 'own']), id: uuid }),
  url: z
    .string()
    .trim()
    .min(1, 'Paste a link first.')
    .max(2000, 'That link is too long.')
    .regex(/^https?:\/\//i, 'Links must start with http:// or https://.'),
});

async function evidenceTarget(supabase: Supabase, kind: 'entry' | 'own', id: string): Promise<EvidenceTarget | null> {
  if (kind === 'entry') {
    const entry = await loadEntryRef(supabase, id);
    return entry ? { kind: 'trackerEntry', clientId: entry.clientId, taskOwnerIds: entry.taskOwnerIds } : null;
  }
  const task = await loadMemberTask(supabase, id);
  return task ? { kind: 'memberTask', ownerId: task.ownerId, clientId: task.clientId } : null;
}

/** "+ Add link" on a weekly row (Tracker cell or own task). Saved at once; the HTTP check follows in the background. */
export async function addWeeklyLink(input: z.input<typeof linkInput>): Promise<ActionResult<{ id: string }>> {
  try {
    const parsed = linkInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    const supabase = await createClient();
    const { kind, id } = parsed.data.target;
    const target = await evidenceTarget(supabase, kind, id);
    if (!target) return fail('That task no longer exists.');
    assertCan(user, 'evidence.add', target);
    const res = await insertCheckedLink(
      supabase,
      kind === 'entry' ? { tracker_entry_id: id } : { member_task_id: id },
      parsed.data.url,
      user.id,
    );
    return res;
  } catch (err) {
    return fromUnknownError(err);
  }
}

const removeInput = z.object({ linkId: uuid });

export async function removeWeeklyLink(input: z.input<typeof removeInput>): Promise<ActionResult<undefined>> {
  try {
    const parsed = removeInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    const supabase = await createClient();
    const { data: link } = await supabase
      .from('evidence_links')
      .select('id, added_by, tracker_entry_id, member_task_id')
      .eq('id', parsed.data.linkId)
      .maybeSingle();
    if (!link) return fail('That link was already removed.');
    const target = link.tracker_entry_id
      ? await evidenceTarget(supabase, 'entry', link.tracker_entry_id)
      : link.member_task_id
        ? await evidenceTarget(supabase, 'own', link.member_task_id)
        : null;
    if (!target) return fail('That task no longer exists.');
    assertCan(user, 'evidence.remove', { addedBy: link.added_by, target });
    const { error } = await supabase.from('evidence_links').delete().eq('id', link.id);
    if (error) return dbError(error);
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const userInput = z.object({ userId: uuid });

/** Assigned projects panel data: every client, whether it is assigned, and open cells. */
export async function getAssignedProjects(input: z.input<typeof userInput>): Promise<ActionResult<AssignedProject[]>> {
  try {
    const parsed = userInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'clients.view');
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('assigned_projects', { p_user_id: parsed.data.userId });
    if (error) return dbError(error);
    return ok(assignedProjectsSchema.parse(data));
  } catch (err) {
    return fromUnknownError(err);
  }
}

const assignInput = z.object({ userId: uuid, clientId: uuid, assigned: z.boolean() });

/** Checking a client assigns it, unchecking unassigns it (Admin only). */
export async function setAssignment(input: z.input<typeof assignInput>): Promise<ActionResult<undefined>> {
  try {
    const parsed = assignInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'clients.assign');
    const supabase = await createClient();
    const { userId, clientId, assigned } = parsed.data;
    const { error } = assigned
      ? await supabase
          .from('client_assignments')
          .upsert({ user_id: userId, client_id: clientId }, { onConflict: 'client_id,user_id', ignoreDuplicates: true })
      : await supabase.from('client_assignments').delete().eq('user_id', userId).eq('client_id', clientId);
    if (error) return dbError(error);
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const moveInput = z.object({ clientId: uuid, fromId: uuid, toId: uuid });

/** Moves a client from one member's weekly table to another's in one step (Admin only). */
export async function reassignClient(input: z.input<typeof moveInput>): Promise<ActionResult<undefined>> {
  try {
    const parsed = moveInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'clients.assign');
    const supabase = await createClient();
    const { error } = await supabase.rpc('reassign_client', {
      p_client_id: parsed.data.clientId,
      p_from: parsed.data.fromId,
      p_to: parsed.data.toId,
    });
    if (error) return /not assigned|different member/i.test(error.message) ? fail(error.message) : dbError(error);
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}
