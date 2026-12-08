'use server';
import { autoAssignees } from '@/lib/clients/autoAssign';

import { z } from 'zod';
import { assertCan, AuthorityError } from '@/lib/auth/permissions';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { firstPhaseTaskSchema, nextTaskCode } from '@/lib/manage/firstTask';
import { generatePassword } from '@/lib/manage/password';
import {
  CLIENT_COLUMNS,
  LIMITS,
  MEMBER_COLUMNS,
  TASK_COLUMNS,
  sameName,
  toManageClient,
  toManageMember,
  toManageTask,
  type ManageClient,
  type ManageMember,
  type ManageTask,
} from '@/lib/manage/types';
import { defaultWhen, parseWhen, whenMatches } from '@/lib/manage/when';
import { getSecret, maskSecret, saveSecret, type SecretKey } from '@/lib/settings';
import { STAFF_PORTAL_EMAIL_ERROR } from '@/lib/portal/staffEmail';
import { runProvider, TEST_BUDGET_MS } from '@/lib/pilot/llm';
import { todayIst } from '@/lib/domain/dates';
import { CLIENT_SERVICES, normalizeServices } from '@/lib/clients/services';
import { CLIENT_TYPES } from '@/lib/weekly/model';
import type { TaskMasterRow } from '@/lib/supabase/types';
import { dbError, requireStaffAction, type Supabase } from './shared';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from './result';

/**
 * Manage (spec 3.9). Admin only: every action checks lib/auth/permissions.ts,
 * then writes with the Admin's own session so RLS checks again. The service
 * role is used only for Supabase Auth (passwords, emails, sign-in bans) after
 * that check. Every change is written to activity_log by the log_mutation trigger.
 * Insert actions return the full new row so the table shows it at once.
 */

const uuid = z.string().uuid();
const optionalUrl = z
  .string()
  .trim()
  .max(2000, 'That link is too long.')
  .refine((v) => v === '' || /^https:\/\/\S+$/i.test(v), 'Use a full link that starts with https://');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date.');
const clientName = z
  .string()
  .trim()
  .min(1, 'Name the client.')
  .max(LIMITS.clientName, `Client names can be at most ${LIMITS.clientName} characters.`);
const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(LIMITS.email, `Emails can be at most ${LIMITS.email} characters.`)
  .refine((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Enter a valid email address.');

// ---------------------------------------------------------------- clients

/** Another active client with the same name (case-insensitive), if any. */
async function clientNameClash(supabase: Supabase, name: string, exceptId: string | null): Promise<string | null> {
  const { data } = await supabase.from('clients').select('id, client_code, name').is('archived_at', null).ilike('name', name.trim());
  const hit = (data ?? []).find((c) => c.id !== exceptId && sameName(c.name, name));
  return hit ? `${hit.client_code} is already called ${hit.name}. Use a different name.` : null;
}

const clientField = z.discriminatedUnion('field', [
  z.object({ id: uuid, field: z.literal('name'), value: clientName }),
  z.object({ id: uuid, field: z.literal('client_type'), value: z.enum(CLIENT_TYPES) }),
  z.object({ id: uuid, field: z.literal('status_new_old'), value: z.enum(['New', 'Old']) }),
  z.object({ id: uuid, field: z.literal('onboarding_date'), value: isoDate }),
  z.object({ id: uuid, field: z.literal('portal_email'), value: z.union([z.literal(''), email]) }),
  z.object({ id: uuid, field: z.enum(['sheet_url', 'drive_url']), value: optionalUrl }),
  z.object({ id: uuid, field: z.literal('services'), value: z.array(z.enum(CLIENT_SERVICES)).max(CLIENT_SERVICES.length) }),
]);

export async function updateClientField(input: z.input<typeof clientField>): Promise<ActionResult<ManageClient>> {
  try {
    const parsed = clientField.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'clients.edit');
    const supabase = await createClient();
    const { id, field, value } = parsed.data;
    if (field === 'name') {
      const clash = await clientNameClash(supabase, value, id);
      if (clash) return fail(clash, { value: clash });
    }
    if (field === 'portal_email' && value) {
      // A staff email would let the portal form touch a staff account; refuse it here. Uses the service role: staff emails are not readable to every member.
      const { data: staff } = await createAdminClient().from('users_profile').select('id').ilike('work_email', value.trim()).limit(1);
      if (staff?.length) return fail(STAFF_PORTAL_EMAIL_ERROR, { value: STAFF_PORTAL_EMAIL_ERROR });
    }
    const patch =
      field === 'services'
        ? { services: normalizeServices(value as string[]) }
        : field === 'client_type'
        ? { client_type: value as (typeof CLIENT_TYPES)[number] }
        : field === 'status_new_old'
          ? { status_new_old: value as 'New' | 'Old' }
          : field === 'name' || field === 'onboarding_date'
            ? { [field]: value }
            : { [field]: value === '' ? null : value };
    const { data, error } = await supabase.from('clients').update(patch).eq('id', id).select(CLIENT_COLUMNS).maybeSingle();
    if (error) return dbError(error);
    if (!data) return fail('That client was removed.');
    return ok(toManageClient(data));
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** sort_order for a new row: below afterId, or after the last row when afterId is null. */
async function sortBelow(supabase: Supabase, table: 'clients' | 'tasks_master', afterId: string | null): Promise<number | null> {
  if (afterId === null) {
    const { data: last } = await supabase.from(table).select('sort_order').order('sort_order', { ascending: false }).limit(1).maybeSingle();
    return Number(last?.sort_order ?? 0) + 1;
  }
  const { data: after } = await supabase.from(table).select('sort_order').eq('id', afterId).maybeSingle();
  if (!after) return null;
  const { data: next } = await supabase
    .from(table)
    .select('sort_order')
    .gt('sort_order', after.sort_order)
    .order('sort_order')
    .limit(1)
    .maybeSingle();
  const a = Number(after.sort_order);
  return next ? (a + Number(next.sort_order)) / 2 : a + 1;
}

const clientInsertInput = z.object({
  afterId: uuid.nullable(),
  name: clientName,
  onboarding: isoDate.optional(),
  type: z.enum(CLIENT_TYPES).optional(),
  services: z.array(z.enum(CLIENT_SERVICES)).max(CLIENT_SERVICES.length).optional(),
});

/**
 * Add client: at the end of the list (header button) or directly below a row
 * (the Sheets-style "+"). Creates its Tracker cells. Names must be unique.
 */
export async function insertClient(input: z.input<typeof clientInsertInput>): Promise<ActionResult<ManageClient>> {
  try {
    const parsed = clientInsertInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'clients.edit');
    const supabase = await createClient();
    const { afterId, name } = parsed.data;
    const [clash, sort, last] = await Promise.all([
      clientNameClash(supabase, name, null),
      sortBelow(supabase, 'clients', afterId),
      supabase.from('clients').select('client_code').order('client_code', { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (clash) return fail(clash, { name: clash });
    if (sort === null) return fail('That row was removed. Reload the page.');
    const n = Number(last.data?.client_code.slice(4) ?? 0) + 1;
    const code = `PXL-${String(n).padStart(3, '0')}`;
    const { data, error } = await supabase
      .from('clients')
      .insert({
        client_code: code,
        name,
        onboarding_date: parsed.data.onboarding ?? todayIst(),
        ...(parsed.data.type ? { client_type: parsed.data.type } : {}),
        ...(parsed.data.services?.length ? { services: normalizeServices(parsed.data.services) } : {}),
        sort_order: sort,
      })
      .select(CLIENT_COLUMNS)
      .single();
    if (error) return dbError(error);
    // Round 9: no automatic assignment. Admins see every client by role; the team is set by hand.
    const auto = autoAssignees('new-client', []);
    if (auto.length) await supabase.from('client_assignments').insert(auto.map((u) => ({ client_id: data.id, user_id: u })));
    return ok(toManageClient(data));
  } catch (err) {
    return fromUnknownError(err);
  }
}

const archiveInput = z.object({ id: uuid, archived: z.boolean() });

/**
 * Archive or restore a client. Archived clients leave Manage, the Tracker,
 * weekly tables, Client 360, search and chat sharing, and their portal stops
 * signing in. Nothing is deleted, so Restore brings everything back.
 */
export async function archiveClient(input: z.input<typeof archiveInput>): Promise<ActionResult<ManageClient>> {
  try {
    const parsed = archiveInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'clients.edit');
    const supabase = await createClient();
    if (!parsed.data.archived) {
      const { data: row } = await supabase.from('clients').select('name').eq('id', parsed.data.id).maybeSingle();
      if (row) {
        const clash = await clientNameClash(supabase, row.name, parsed.data.id);
        if (clash) return fail(`${clash} Rename one of them first.`);
      }
    }
    const { data, error } = await supabase
      .from('clients')
      .update({ archived_at: parsed.data.archived ? new Date().toISOString() : null })
      .eq('id', parsed.data.id)
      .select(CLIENT_COLUMNS)
      .maybeSingle();
    if (error) return dbError(error);
    if (!data) return fail('That client was removed.');
    return ok(toManageClient(data));
  } catch (err) {
    return fromUnknownError(err);
  }
}

// ---------------------------------------------------------------- tasks

const ownerLabel = z
  .string()
  .trim()
  .min(1, 'Choose at least one owner.')
  .max(120, 'Choose fewer owners.');
const dayOffset = z
  .number({ message: 'Enter a whole number of days.' })
  .int('Enter a whole number of days.')
  .min(0, 'Days start at 0 (the onboarding day). Negative days are not allowed.')
  .max(3650, 'Use 3650 days or fewer.');

const taskField = z.discriminatedUnion('field', [
  z.object({ id: uuid, field: z.literal('title'), value: z.string().trim().min(1, 'Name the task.').max(LIMITS.taskTitle) }),
  z.object({ id: uuid, field: z.literal('when_rule'), value: z.string().trim().min(1, 'Choose when.').max(80) }),
  z.object({ id: uuid, field: z.literal('owner_label'), value: ownerLabel }),
  z.object({ id: uuid, field: z.literal('phase_seq'), value: z.number().int().positive() }),
  z.object({ id: uuid, field: z.enum(['offset_days', 'offset_end_days']), value: dayOffset }),
  z.object({ id: uuid, field: z.literal('client_visible'), value: z.boolean() }),
]);

/** Saves one task cell and returns the whole row as stored, so the table shows the truth. */
export async function updateTaskField(input: z.input<typeof taskField>): Promise<ActionResult<ManageTask>> {
  try {
    const parsed = taskField.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'manage.edit');
    const supabase = await createClient();
    const { id } = parsed.data;
    const d = parsed.data;
    if (d.field === 'owner_label') {
      const { error } = await supabase.rpc('set_task_owners', { p_task_id: id, p_label: d.value });
      if (error) return dbError(error);
      const { data } = await supabase.from('tasks_master').select(TASK_COLUMNS).eq('id', id).maybeSingle();
      return data ? ok(toManageTask(data)) : fail('That task was removed.');
    }
    if (d.field === 'client_visible') {
      // One statement: the task flag and every existing cell of that task move together.
      const { error } = await supabase.rpc('set_task_client_visible', { p_task_id: id, p_value: d.value });
      if (error) return dbError(error);
      const { data } = await supabase.from('tasks_master').select(TASK_COLUMNS).eq('id', id).maybeSingle();
      return data ? ok(toManageTask(data)) : fail('That task was removed.');
    }
    let patch: Partial<TaskMasterRow>;
    if (d.field === 'phase_seq') {
      const { data: phase } = await supabase
        .from('phases_v')
        .select('phase_seq, phase_code, phase_name')
        .eq('phase_seq', d.value)
        .maybeSingle();
      if (!phase) return fail('That phase does not exist.');
      patch = { phase_seq: phase.phase_seq, phase_code: phase.phase_code, phase_name: phase.phase_name };
    } else if (d.field === 'offset_days' || d.field === 'offset_end_days' || d.field === 'when_rule') {
      const { data: t } = await supabase.from('tasks_master').select('offset_days, offset_end_days, when_rule').eq('id', id).maybeSingle();
      if (!t) return fail('That task was removed.');
      if (d.field === 'when_rule') {
        // A label must describe the task's own window; a valid new window moves the dates too.
        const win = parseWhen(d.value);
        if (!win) return fail('Use "Day 5", "Days 31-40" or "By Day 10".', { value: 'Use "Day 5", "Days 31-40" or "By Day 10".' });
        patch = { when_rule: d.value, offset_days: win.start, offset_end_days: win.end };
      } else {
        const start = d.field === 'offset_days' ? d.value : t.offset_days;
        const end = d.field === 'offset_end_days' ? d.value : t.offset_end_days;
        if (end < start) {
          const msg = `The end day (${end}) must be on or after the start day (${start}).`;
          return fail(msg, { value: msg });
        }
        patch = { [d.field]: d.value };
        if (!whenMatches(t.when_rule, start, end)) patch.when_rule = defaultWhen(start, end);
      }
    } else {
      patch = { [d.field]: d.value } as Partial<TaskMasterRow>;
    }
    const { data, error } = await supabase.from('tasks_master').update(patch).eq('id', id).select(TASK_COLUMNS).maybeSingle();
    if (error) return dbError(error);
    if (!data) return fail('That task was removed.');
    return ok(toManageTask(data));
  } catch (err) {
    return fromUnknownError(err);
  }
}

const insertInput = z.object({ afterId: uuid });

/** The Sheets-style "+": a new task in the same phase directly below (one Tracker cell per client). */
export async function insertTaskBelow(input: z.input<typeof insertInput>): Promise<ActionResult<ManageTask>> {
  try {
    const parsed = insertInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'manage.edit');
    const supabase = await createClient();
    const [{ data: above }, sort, { data: codes }] = await Promise.all([
      supabase
        .from('tasks_master')
        .select('phase_seq, phase_code, phase_name, owner_label, owner_function, when_rule, offset_days, offset_end_days')
        .eq('id', parsed.data.afterId)
        .maybeSingle(),
      sortBelow(supabase, 'tasks_master', parsed.data.afterId),
      supabase.from('tasks_master').select('task_code'),
    ]);
    if (!above || sort === null) return fail('That row was removed. Reload the page.');
    const code = nextTaskCode((codes ?? []).map((c) => c.task_code));
    const { data, error } = await supabase
      .from('tasks_master')
      .insert({ ...above, task_code: code, title: 'New task', sort_order: sort, client_visible: true })
      .select(TASK_COLUMNS)
      .single();
    if (error) return dbError(error);
    const { error: ownerError } = await supabase.rpc('set_task_owners', { p_task_id: data.id, p_label: above.owner_label });
    if (ownerError) return dbError(ownerError);
    return ok(toManageTask(data));
  } catch (err) {
    return fromUnknownError(err);
  }
}

/**
 * Add phase: a new phase (code and name) with its first task, after the
 * last phase. Phases are derived from tasks, so a phase exists through its
 * tasks. Works for the very first phase too.
 */
export async function insertPhase(
  input: z.input<typeof firstPhaseTaskSchema>,
): Promise<ActionResult<{ task: ManageTask; phase: { seq: number; code: string; name: string } }>> {
  try {
    const parsed = firstPhaseTaskSchema.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'manage.edit');
    const supabase = await createClient();
    const names = parsed.data.ownerLabel
      .split(/[/,&]/)
      .map((part) => part.trim())
      .filter(Boolean);
    const [peopleRes, codesRes, phasesRes, lastSortRes] = await Promise.all([
      supabase.from('team_public').select('short_name').eq('is_active', true),
      supabase.from('tasks_master').select('task_code'),
      supabase.from('tasks_master').select('phase_seq, phase_code').order('phase_seq', { ascending: false }),
      supabase.from('tasks_master').select('sort_order').order('sort_order', { ascending: false }).limit(1).maybeSingle(),
    ]);
    for (const r of [peopleRes, codesRes, phasesRes, lastSortRes]) if (r.error) return dbError(r.error);
    const known = new Set((peopleRes.data ?? []).map((p) => p.short_name.toLowerCase()));
    if (names.length === 0 || names.some((name) => !known.has(name.toLowerCase()))) {
      return fail('Choose an owner from the team.', { ownerLabel: 'Choose an owner from the team.' });
    }
    const { phaseCode, phaseName, title, ownerLabel: label } = parsed.data;
    if ((phasesRes.data ?? []).some((p) => p.phase_code.toUpperCase() === phaseCode)) {
      return fail(`Phase ${phaseCode} already exists. Use a new code, such as the next number.`, { phaseCode: `${phaseCode} is already used.` });
    }
    const phaseSeq = (phasesRes.data?.[0]?.phase_seq ?? 0) + 1;
    const code = nextTaskCode((codesRes.data ?? []).map((c) => c.task_code));
    const { data, error } = await supabase
      .from('tasks_master')
      .insert({
        task_code: code,
        phase_seq: phaseSeq,
        phase_code: phaseCode,
        phase_name: phaseName,
        title,
        owner_label: label,
        when_rule: 'Day 1',
        offset_days: 0,
        offset_end_days: 0,
        sort_order: Number(lastSortRes.data?.sort_order ?? 0) + 1,
        client_visible: true,
      })
      .select(TASK_COLUMNS)
      .single();
    if (error) return dbError(error);
    const { error: ownerError } = await supabase.rpc('set_task_owners', { p_task_id: data.id, p_label: label });
    if (ownerError) {
      await supabase.from('tasks_master').delete().eq('id', data.id);
      return dbError(ownerError);
    }
    return ok({ task: toManageTask(data), phase: { seq: phaseSeq, code: phaseCode, name: phaseName } });
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Kept for older clients of this action name: same as insertPhase. */
export async function insertFirstPhaseTask(input: z.input<typeof firstPhaseTaskSchema>) {
  return insertPhase(input);
}

/** Archive or restore a task: its Tracker column and weekly rows hide, nothing is deleted. */
export async function archiveTask(input: z.input<typeof archiveInput>): Promise<ActionResult<ManageTask>> {
  try {
    const parsed = archiveInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'manage.edit');
    const supabase = await createClient();
    const { data, error } = await supabase
      .from('tasks_master')
      .update({ archived_at: parsed.data.archived ? new Date().toISOString() : null })
      .eq('id', parsed.data.id)
      .select(TASK_COLUMNS)
      .maybeSingle();
    if (error) return dbError(error);
    if (!data) return fail('That task was removed.');
    return ok(toManageTask(data));
  } catch (err) {
    return fromUnknownError(err);
  }
}

// ---------------------------------------------------------------- reorder

const reorderInput = z.object({
  kind: z.enum(['clients', 'tasks', 'team']),
  ids: z.array(uuid).min(1).max(2000),
  /** Tasks only: the dragged task takes the phase of the row it was dropped next to. */
  moved: z.object({ id: uuid, phaseSeq: z.number().int().positive() }).optional(),
});

export async function reorderRows(input: z.input<typeof reorderInput>): Promise<ActionResult<{ changed: number }>> {
  try {
    const parsed = reorderInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'manage.edit');
    const supabase = await createClient();
    const { kind, ids, moved } = parsed.data;
    if (kind === 'tasks' && moved) {
      const res = await updateTaskField({ id: moved.id, field: 'phase_seq', value: moved.phaseSeq });
      if (!res.ok) return res;
    }
    const { data, error } = await supabase.rpc('reorder_rows', { p_kind: kind, p_ids: ids });
    if (error) return dbError(error);
    return ok({ changed: Number(data ?? 0) });
  } catch (err) {
    return fromUnknownError(err);
  }
}

// ---------------------------------------------------------------- team

const memberField = z.discriminatedUnion('field', [
  z.object({ id: uuid, field: z.literal('name'), value: z.string().trim().min(1, 'Enter a name.').max(LIMITS.memberName) }),
  z.object({ id: uuid, field: z.literal('function'), value: z.string().trim().max(LIMITS.memberFunction) }),
  z.object({ id: uuid, field: z.literal('work_email'), value: email }),
  z.object({ id: uuid, field: z.enum(['is_lead', 'can_edit_weekly_links', 'is_admin']), value: z.boolean() }),
]);

async function memberRow(supabase: Supabase, id: string): Promise<ActionResult<ManageMember>> {
  const { data, error } = await supabase.from('team_public').select(MEMBER_COLUMNS).eq('id', id).maybeSingle();
  if (error) return dbError(error);
  return data ? ok(toManageMember(data)) : fail('That team member was removed.');
}

/** Saves one team cell or switch and returns the row as stored. */
export async function updateMemberField(input: z.input<typeof memberField>): Promise<ActionResult<ManageMember>> {
  try {
    const parsed = memberField.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'manage.edit');
    const supabase = await createClient();
    const d = parsed.data;
    const { data: target } = await supabase.from('team_public').select('id, role, is_active').eq('id', d.id).maybeSingle();
    if (!target) return fail('That team member was removed.');

    if (d.field === 'is_admin') {
      if ((target.role === 'admin') === d.value) return memberRow(supabase, d.id);
      const { count } = await supabase
        .from('team_public')
        .select('id', { count: 'exact', head: true })
        .eq('role', 'admin')
        .eq('is_active', true);
      if (target.role === 'admin' && !d.value && (count ?? 0) <= 1) {
        return fail('Cadence needs at least one Admin. Make someone else Admin first.');
      }
      assertCan(user, 'team.setAdmin', {
        targetUserId: d.id,
        targetIsAdmin: target.role === 'admin',
        makeAdmin: d.value,
        activeAdminCount: count ?? 0,
      });
      const { error } = await supabase
        .from('users_profile')
        .update({ role: d.value ? 'admin' : 'member' })
        .eq('id', d.id);
      if (error) return dbError(error);
      // Round 9: promoting someone to Admin assigns no clients (Admins see every client by role).
      if (d.value) {
        const { data: clients } = await supabase.from('clients').select('id');
        const auto = autoAssignees('promoted-admin', []);
        if (auto.length) await supabase.from('client_assignments').upsert((clients ?? []).flatMap((c) => auto.map((u) => ({ client_id: c.id, user_id: u }))), { onConflict: 'client_id,user_id', ignoreDuplicates: true });
      }
      return memberRow(supabase, d.id);
    }
    if (d.field === 'is_lead') assertCan(user, 'team.setLead');
    if (d.field === 'work_email') {
      const { error: authError } = await createAdminClient().auth.admin.updateUserById(d.id, { email: d.value, email_confirm: true });
      if (authError) return fail(/already/i.test(authError.message) ? 'That email is already used by another account.' : 'Could not change the sign-in email. Try again.');
    }
    const patch = d.field === 'function' ? { function: d.value || null } : { [d.field]: d.value };
    const { error } = await supabase.from('users_profile').update(patch).eq('id', d.id);
    if (error) return dbError(error);
    return memberRow(supabase, d.id);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const activeInput = z.object({ id: uuid, active: z.boolean() });

/**
 * Deactivate or reactivate a team member. Deactivated people cannot sign in
 * (their account is banned in Supabase Auth and RLS no longer treats them as
 * staff), and they leave every team list. Their history stays.
 */
export async function setMemberActive(input: z.input<typeof activeInput>): Promise<ActionResult<ManageMember>> {
  try {
    const parsed = activeInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'manage.edit');
    const { id, active } = parsed.data;
    if (id === user.id && !active) return fail('You cannot deactivate yourself.');
    const supabase = await createClient();
    const { error } = await supabase.from('users_profile').update({ is_active: active }).eq('id', id);
    if (error) return dbError(error);
    const { error: banError } = await createAdminClient().auth.admin.updateUserById(id, { ban_duration: active ? 'none' : '876000h' });
    if (banError) console.error(banError);
    const { data } = await createAdminClient().from('users_profile').select(MEMBER_COLUMNS).eq('id', id).maybeSingle();
    return data ? ok(toManageMember(data)) : fail('That team member was removed.');
  } catch (err) {
    return fromUnknownError(err);
  }
}

const newMemberInput = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(LIMITS.memberName),
  function: z.string().trim().max(LIMITS.memberFunction),
  email,
  afterId: uuid.optional(),
});

/**
 * Adds a team member: a Supabase Auth account with a generated password,
 * the profile row (their weekly table) and the encrypted display copy of the
 * password. All or nothing: if a later step fails, the earlier ones are undone.
 */
export async function addTeamMember(input: z.input<typeof newMemberInput>): Promise<ActionResult<{ member: ManageMember; password: string }>> {
  try {
    const parsed = newMemberInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'manage.edit');
    assertCan(user, 'team.managePasswords');
    const key = process.env.PASSWORD_DISPLAY_KEY ?? '';
    if (key.length < 16) return fail('PASSWORD_DISPLAY_KEY is not set on the server. See the README.');
    const supabase = await createClient();
    const { name, email: workEmail } = parsed.data;
    const short = name.split(/\s+/)[0]!;
    const [{ data: clash }, { data: team }] = await Promise.all([
      supabase.from('team_public').select('id').ilike('short_name', short).maybeSingle(),
      supabase.from('team_public').select('id, sort_order').order('sort_order'),
    ]);
    if (clash) return fail(`Someone is already called ${short}. Use a different first name.`, { name: 'Short name already used.' });

    const after = parsed.data.afterId ? (team?.findIndex((m) => m.id === parsed.data.afterId) ?? -1) : -1;
    const a = after >= 0 ? Number(team![after]!.sort_order) : Number(team?.at(-1)?.sort_order ?? 0);
    const b = after >= 0 && team![after + 1] ? Number(team![after + 1]!.sort_order) : a + 2;
    const password = generatePassword();

    const admin = createAdminClient();
    const { data: created, error: authError } = await admin.auth.admin.createUser({ email: workEmail, password, email_confirm: true });
    if (authError || !created.user) {
      return authError && /already/i.test(authError.message)
        ? fail('That email already has an account.', { email: 'That email already has an account.' })
        : fail('Could not create the sign-in account. Nothing was saved. Try again.');
    }
    const undoAuth = () => admin.auth.admin.deleteUser(created.user!.id);
    const { error } = await supabase.from('users_profile').insert({
      id: created.user.id,
      name,
      short_name: short,
      role: 'member',
      function: parsed.data.function || null,
      work_email: workEmail,
      is_lead: false,
      can_edit_weekly_links: false,
      sort_order: (a + b) / 2,
      is_active: true,
    });
    if (error) {
      await undoAuth();
      return dbError(error);
    }
    const { error: pwError } = await supabase.rpc('admin_set_password_display', {
      p_user_id: created.user.id,
      p_password: password,
      p_key: key,
    });
    if (pwError) {
      await admin.from('users_profile').delete().eq('id', created.user.id);
      await undoAuth();
      const res = dbError(pwError);
      return fail(`${res.ok ? '' : res.error} Nothing was saved.`.trim());
    }
    const row = await memberRow(supabase, created.user.id);
    if (!row.ok) return row;
    return ok({ member: row.data, password });
  } catch (err) {
    return fromUnknownError(err);
  }
}

// ---------------------------------------------------------------- passwords

const revealInput = z.object({ userId: uuid, reason: z.enum(['reveal', 'copy']) });

/** Eye and copy icons. Admin only; the RPC logs every call. */
export async function revealPassword(input: z.input<typeof revealInput>): Promise<ActionResult<{ password: string | null }>> {
  try {
    const parsed = revealInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'team.managePasswords');
    const key = process.env.PASSWORD_DISPLAY_KEY ?? '';
    if (key.length < 16) return fail('PASSWORD_DISPLAY_KEY is not set on the server. See the README.');
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('admin_reveal_password', {
      p_user_id: parsed.data.userId,
      p_key: key,
      p_reason: parsed.data.reason,
    });
    if (error) return dbError(error);
    return ok({ password: data });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const setPasswordInput = z.object({
  userId: uuid,
  password: z
    .string()
    .min(8, 'Use at least 8 characters.')
    .max(72, 'Use at most 72 characters.')
    .refine((v) => v.trim() === v, 'No spaces at the start or end.'),
});

/** Key icon: sets the sign-in password (Supabase Auth) and the encrypted display copy. */
export async function setMemberPassword(input: z.input<typeof setPasswordInput>): Promise<ActionResult<undefined>> {
  try {
    const parsed = setPasswordInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'team.managePasswords');
    const key = process.env.PASSWORD_DISPLAY_KEY ?? '';
    if (key.length < 16) return fail('PASSWORD_DISPLAY_KEY is not set on the server. See the README.');
    const { userId, password } = parsed.data;
    const { error: authError } = await createAdminClient().auth.admin.updateUserById(userId, { password });
    if (authError) {
      const msg = authPasswordError(authError.message);
      return fail(msg, { password: msg });
    }
    const supabase = await createClient();
    const { error } = await supabase.rpc('admin_set_password_display', { p_user_id: userId, p_password: password, p_key: key });
    if (error) {
      // Sign-in already uses the new password; say so, so the Admin copies it now.
      const res = dbError(error);
      return fail(`The new password works for sign-in, but Cadence could not keep a copy to show later. ${res.ok ? '' : res.error} Copy it now.`.replace(/\s+/g, ' ').trim());
    }
    await createAdminClient()
      .from('activity_log')
      .insert({ actor_id: user.id, entity_type: 'users_profile', entity_id: userId, action: 'password_change', message: null });
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Supabase Auth password errors as a sentence for the Admin. */
function authPasswordError(message: string): string {
  if (/not.?found/i.test(message)) return 'This person has no sign-in account. Remove and add them again.';
  if (/weak|pwned|leaked|characters/i.test(message)) return 'Supabase rejected this password as too weak. Generate a new one.';
  if (/same/i.test(message)) return 'That is already their password.';
  return 'Could not change the sign-in password. Nothing was changed. Try again.';
}

/** "Generate new": a 12-character password made on the server. Not saved until the Admin presses Save. */
export async function suggestPassword(): Promise<ActionResult<{ password: string }>> {
  try {
    const user = await requireStaffAction();
    assertCan(user, 'team.managePasswords');
    return ok({ password: generatePassword() });
  } catch (err) {
    return fromUnknownError(err);
  }
}

// ---------------------------------------------------------------- AI keys and integrations

export interface IntegrationSummary {
  key: SecretKey;
  masked: string | null;
  source: 'saved' | 'env' | 'none';
}

export async function getIntegrations(): Promise<ActionResult<IntegrationSummary[]>> {
  try {
    const user = await requireStaffAction();
    assertCan(user, 'settings.manageKeys');
    const keys: SecretKey[] = ['groq', 'gemini', 'slack', 'resend'];
    const out = await Promise.all(
      keys.map(async (k) => {
        try {
          const s = await getSecret(k);
          return { key: k, masked: maskSecret(s.value), source: s.source };
        } catch {
          return { key: k, masked: null, source: 'none' as const };
        }
      }),
    );
    return ok(out);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const keyInput = z.object({ key: z.enum(['groq', 'gemini', 'slack', 'resend']), value: z.string().trim().max(500) });

export async function saveIntegrationKey(input: z.input<typeof keyInput>): Promise<ActionResult<{ masked: string | null }>> {
  try {
    const parsed = keyInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'settings.manageKeys');
    const { key, value } = parsed.data;
    if (key === 'slack' && value && !/^https:\/\/hooks\.slack\.com\//.test(value)) {
      return fail('Slack webhooks start with https://hooks.slack.com/', { value: 'Not a Slack webhook URL.' });
    }
    await saveSecret(key, value || null, user.id);
    return ok({ masked: maskSecret(value || null) });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const testInput = z.object({ key: z.enum(['groq', 'gemini']) });

/**
 * "Test" button: one tiny chat call with the model Pilot would use, so a retired
 * model or a rejected key shows here and not only in Pilot. Returns OK or the HTTP status, never the key.
 */
export async function testIntegrationKey(input: z.input<typeof testInput>): Promise<ActionResult<{ message: string }>> {
  try {
    const parsed = testInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'settings.manageKeys');
    const { value } = await getSecret(parsed.data.key);
    if (!value) return fail('No key saved yet.');
    const r = await runProvider(parsed.data.key, value, {
      messages: [{ role: 'user', content: 'Reply with the word ok.' }],
      max_tokens: 5,
      temperature: 0,
    }, { budgetMs: TEST_BUDGET_MS }).catch(() => null);
    if (!r) return fail('No reply from the provider. Check the server has internet access.');
    if (r.timedOut) {
      const [me, other] = parsed.data.key === 'gemini' ? ['Gemini', 'Groq'] : ['Groq', 'Gemini'];
      return fail(`${me} did not answer within 15 seconds. It may be busy; try again or rely on ${other}.`);
    }
    if (r.message) return ok({ message: `OK (HTTP ${r.status}, model ${r.model}${r.discovered ? ', found from the provider list' : ''}${r.tried.length > 1 ? `; tried ${r.tried.join(', ')}` : ''})` });
    const last = r.status;
    const lastDetail = r.detail;
    const why = last === 401 || last === 403 ? 'the key was rejected' : last === 404 || last === 400 ? 'the model id was not accepted (set GROQ_MODEL or GEMINI_MODEL)' : last === 429 ? 'rate limited' : last === 503 || last === 500 || last === 502 || last === 504 ? 'the provider is busy, try again in a minute' : 'the provider failed';
    return fail(`HTTP ${last} (tried ${r.tried.join(', ')}): ${why}.${lastDetail ? ` ${lastDetail}` : ''}`);
  } catch (err) {
    if (err instanceof AuthorityError) return fail(err.message);
    return fromUnknownError(err);
  }
}
