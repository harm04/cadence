'use server';

import { z } from 'zod';
import { assertCan, AuthorityError } from '@/lib/auth/permissions';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { firstPhaseTaskSchema, nextTaskCode } from '@/lib/manage/firstTask';
import { generatePassword } from '@/lib/manage/password';
import { getSecret, maskSecret, saveSecret, type SecretKey } from '@/lib/settings';
import { todayIst } from '@/lib/domain/dates';
import { CLIENT_TYPES } from '@/lib/weekly/model';
import type { TaskMasterRow } from '@/lib/supabase/types';
import { dbError, requireStaffAction } from './shared';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from './result';

/**
 * Manage (spec 3.9). Admin only: every action checks lib/auth/permissions.ts,
 * then writes with the Admin's own session so RLS checks again. The service
 * role is used only for Supabase Auth (passwords, emails) after that check.
 * Every change is written to activity_log by the log_mutation trigger.
 */

const uuid = z.string().uuid();
const optionalUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((v) => v === '' || /^https?:\/\//i.test(v), 'Links must start with http:// or https://.');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date.');

// ---------------------------------------------------------------- clients

const clientField = z.discriminatedUnion('field', [
  z.object({ id: uuid, field: z.literal('name'), value: z.string().trim().min(1, 'Name the client.').max(120) }),
  z.object({ id: uuid, field: z.literal('client_type'), value: z.enum(CLIENT_TYPES) }),
  z.object({ id: uuid, field: z.literal('status_new_old'), value: z.enum(['New', 'Old']) }),
  z.object({ id: uuid, field: z.literal('onboarding_date'), value: isoDate }),
  z.object({
    id: uuid,
    field: z.literal('portal_email'),
    value: z
      .string()
      .trim()
      .toLowerCase()
      .max(200)
      .refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Enter a valid email.'),
  }),
  z.object({ id: uuid, field: z.enum(['sheet_url', 'drive_url']), value: optionalUrl }),
]);

export async function updateClientField(input: z.input<typeof clientField>): Promise<ActionResult<undefined>> {
  try {
    const parsed = clientField.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'clients.edit');
    const supabase = await createClient();
    const { id, field, value } = parsed.data;
    const patch =
      field === 'client_type'
        ? { client_type: value as (typeof CLIENT_TYPES)[number] }
        : field === 'status_new_old'
          ? { status_new_old: value as 'New' | 'Old' }
          : field === 'name' || field === 'onboarding_date'
            ? { [field]: value }
            : { [field]: value === '' ? null : value };
    const { data, error } = await supabase.from('clients').update(patch).eq('id', id).select('id');
    if (error) return dbError(error);
    if (!data?.length) return fail('That client was removed.');
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const insertInput = z.object({ afterId: uuid });
const clientInsertInput = z.object({ afterId: uuid.nullable() });

async function between(table: 'clients' | 'tasks_master', afterId: string | null) {
  const supabase = await createClient();
  if (afterId === null) {
    const { data: first } = await supabase.from(table).select('sort_order').order('sort_order').limit(1).maybeSingle();
    return Number(first?.sort_order ?? 1) - 1;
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

/** The Sheets-style "+": a new client directly below the given row, or on top when afterId is null (creates its 309 Tracker cells). */
export async function insertClientBelow(input: z.input<typeof clientInsertInput>): Promise<ActionResult<{ id: string; code: string }>> {
  try {
    const parsed = clientInsertInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'clients.edit');
    const supabase = await createClient();
    const sort = await between('clients', parsed.data.afterId);
    if (sort === null) return fail('That row was removed. Reload the page.');
    const { data: last } = await supabase
      .from('clients')
      .select('client_code')
      .order('client_code', { ascending: false })
      .limit(1)
      .maybeSingle();
    const n = Number(last?.client_code.slice(4) ?? 0) + 1;
    const code = `PXL-${String(n).padStart(3, '0')}`;
    const { data, error } = await supabase
      .from('clients')
      .insert({ client_code: code, name: 'New client', onboarding_date: todayIst(), sort_order: sort })
      .select('id')
      .single();
    if (error) return dbError(error);
    // Admins see every client (spec 13): assign the new client to every active Admin.
    const { data: admins } = await supabase.from('team_public').select('id').eq('role', 'admin').eq('is_active', true);
    if (admins?.length) await supabase.from('client_assignments').insert(admins.map((a) => ({ client_id: data.id, user_id: a.id })));
    return ok({ id: data.id, code });
  } catch (err) {
    return fromUnknownError(err);
  }
}

// ---------------------------------------------------------------- tasks

const taskField = z.discriminatedUnion('field', [
  z.object({ id: uuid, field: z.literal('title'), value: z.string().trim().min(1, 'Name the task.').max(200) }),
  z.object({ id: uuid, field: z.literal('when_rule'), value: z.string().trim().min(1, 'Describe when.').max(80) }),
  z.object({ id: uuid, field: z.literal('owner_label'), value: z.string().trim().min(1, 'Name at least one owner.').max(120) }),
  z.object({ id: uuid, field: z.literal('phase_seq'), value: z.number().int().positive() }),
  z.object({ id: uuid, field: z.enum(['offset_days', 'offset_end_days']), value: z.number().int().min(0).max(3650) }),
  z.object({ id: uuid, field: z.literal('client_visible'), value: z.boolean() }),
]);

export async function updateTaskField(input: z.input<typeof taskField>): Promise<ActionResult<undefined>> {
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
      return ok(undefined);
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
    } else if (d.field === 'offset_days' || d.field === 'offset_end_days') {
      const { data: t } = await supabase.from('tasks_master').select('offset_days, offset_end_days').eq('id', id).maybeSingle();
      if (!t) return fail('That task was removed.');
      const start = d.field === 'offset_days' ? d.value : t.offset_days;
      const end = d.field === 'offset_end_days' ? d.value : t.offset_end_days;
      if (end < start) return fail('The end day must be on or after the start day.', { value: 'End day comes before start day.' });
      patch = { [d.field]: d.value };
    } else {
      patch = { [d.field]: d.value };
    }
    const { data, error } = await supabase.from('tasks_master').update(patch).eq('id', id).select('id');
    if (error) return dbError(error);
    if (!data?.length) return fail('That task was removed.');
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** The Sheets-style "+": a new task in the same phase directly below (one Tracker cell per client). */
export async function insertTaskBelow(input: z.input<typeof insertInput>): Promise<ActionResult<{ id: string; code: string }>> {
  try {
    const parsed = insertInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'manage.edit');
    const supabase = await createClient();
    const { data: above } = await supabase
      .from('tasks_master')
      .select('phase_seq, phase_code, phase_name, owner_label, owner_function, when_rule, offset_days, offset_end_days')
      .eq('id', parsed.data.afterId)
      .maybeSingle();
    if (!above) return fail('That row was removed. Reload the page.');
    const sort = await between('tasks_master', parsed.data.afterId);
    if (sort === null) return fail('That row was removed. Reload the page.');
    const { data: codes } = await supabase.from('tasks_master').select('task_code');
    const code = nextTaskCode((codes ?? []).map((c) => c.task_code));
    const { data, error } = await supabase
      .from('tasks_master')
      .insert({ ...above, task_code: code, title: 'New task', sort_order: sort, client_visible: true })
      .select('id')
      .single();
    if (error) return dbError(error);
    const { error: ownerError } = await supabase.rpc('set_task_owners', { p_task_id: data.id, p_label: above.owner_label });
    if (ownerError) return dbError(ownerError);
    return ok({ id: data.id, code });
  } catch (err) {
    return fromUnknownError(err);
  }
}

/**
 * First row in an empty tasks_master. Phases are derived from tasks, so the
 * phase code and name travel with this task. Later rows still use insertTaskBelow.
 */
export async function insertFirstPhaseTask(
  input: z.input<typeof firstPhaseTaskSchema>,
): Promise<ActionResult<{ id: string; code: string; phaseSeq: number }>> {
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
    const [countRes, peopleRes, codesRes, lastPhaseRes] = await Promise.all([
      supabase.from('tasks_master').select('id', { count: 'exact', head: true }).is('archived_at', null),
      supabase.from('team_public').select('short_name').eq('is_active', true),
      supabase.from('tasks_master').select('task_code'),
      supabase.from('tasks_master').select('phase_seq').order('phase_seq', { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (countRes.error) return dbError(countRes.error);
    if ((countRes.count ?? 0) > 0) return fail('Tasks already exist. Use + Add task on a row.');
    if (peopleRes.error) return dbError(peopleRes.error);
    const known = new Set((peopleRes.data ?? []).map((p) => p.short_name.toLowerCase()));
    if (names.length === 0 || names.some((name) => !known.has(name.toLowerCase()))) {
      return fail('Choose an owner from the team.', { ownerLabel: 'Choose an owner from the team.' });
    }
    if (codesRes.error) return dbError(codesRes.error);
    if (lastPhaseRes.error) return dbError(lastPhaseRes.error);
    const phaseSeq = (lastPhaseRes.data?.phase_seq ?? 0) + 1;
    const code = nextTaskCode((codesRes.data ?? []).map((c) => c.task_code));
    const { phaseCode, phaseName, title, ownerLabel } = parsed.data;
    const { data, error } = await supabase
      .from('tasks_master')
      .insert({
        task_code: code,
        phase_seq: phaseSeq,
        phase_code: phaseCode,
        phase_name: phaseName,
        title,
        owner_label: ownerLabel,
        when_rule: 'Day 1',
        offset_days: 0,
        offset_end_days: 0,
        sort_order: 1,
        client_visible: true,
      })
      .select('id')
      .single();
    if (error) return dbError(error);
    const { error: ownerError } = await supabase.rpc('set_task_owners', { p_task_id: data.id, p_label: ownerLabel });
    if (ownerError) {
      await supabase.from('tasks_master').delete().eq('id', data.id);
      return dbError(ownerError);
    }
    return ok({ id: data.id, code, phaseSeq });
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
  z.object({ id: uuid, field: z.literal('name'), value: z.string().trim().min(1, 'Enter a name.').max(80) }),
  z.object({ id: uuid, field: z.literal('function'), value: z.string().trim().max(60) }),
  z.object({ id: uuid, field: z.literal('work_email'), value: z.string().trim().toLowerCase().email('Enter a valid email.') }),
  z.object({ id: uuid, field: z.enum(['is_lead', 'can_edit_weekly_links', 'is_admin']), value: z.boolean() }),
]);

export async function updateMemberField(input: z.input<typeof memberField>): Promise<ActionResult<undefined>> {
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
      const { count } = await supabase
        .from('team_public')
        .select('id', { count: 'exact', head: true })
        .eq('role', 'admin')
        .eq('is_active', true);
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
      if (d.value) {
        // A new Admin sees every client.
        const { data: clients } = await supabase.from('clients').select('id');
        await supabase.from('client_assignments').upsert(
          (clients ?? []).map((c) => ({ client_id: c.id, user_id: d.id })),
          { onConflict: 'client_id,user_id', ignoreDuplicates: true },
        );
      }
      return ok(undefined);
    }
    if (d.field === 'is_lead') assertCan(user, 'team.setLead');
    if (d.field === 'work_email') {
      const { error: authError } = await createAdminClient().auth.admin.updateUserById(d.id, { email: d.value, email_confirm: true });
      if (authError) return fail(/already/i.test(authError.message) ? 'That email is already used by another account.' : authError.message);
    }
    const patch = d.field === 'function' ? { function: d.value || null } : { [d.field]: d.value };
    const { error } = await supabase.from('users_profile').update(patch).eq('id', d.id);
    if (error) return dbError(error);
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const newMemberInput = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(80),
  function: z.string().trim().max(60),
  email: z.string().trim().toLowerCase().email('Enter a valid email.'),
  afterId: uuid.optional(),
});

/** Adds a team member: a Supabase Auth account with a generated password, and a weekly table of their own. */
export async function addTeamMember(input: z.input<typeof newMemberInput>): Promise<ActionResult<{ id: string; password: string }>> {
  try {
    const parsed = newMemberInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'manage.edit');
    assertCan(user, 'team.managePasswords');
    const key = process.env.PASSWORD_DISPLAY_KEY ?? '';
    if (key.length < 16) return fail('PASSWORD_DISPLAY_KEY is not set on the server. See the README.');
    const supabase = await createClient();
    const { name, email } = parsed.data;
    const short = name.split(/\s+/)[0]!;
    const { data: clash } = await supabase.from('team_public').select('id').ilike('short_name', short).maybeSingle();
    if (clash) return fail(`Someone is already called ${short}. Use a different first name.`, { name: 'Short name already used.' });

    const { data: team } = await supabase.from('team_public').select('id, sort_order').order('sort_order');
    const after = parsed.data.afterId ? (team?.findIndex((m) => m.id === parsed.data.afterId) ?? -1) : -1;
    const a = after >= 0 ? Number(team![after]!.sort_order) : Number(team?.at(-1)?.sort_order ?? 0);
    const b = after >= 0 && team![after + 1] ? Number(team![after + 1]!.sort_order) : a + 2;
    const password = generatePassword();

    const admin = createAdminClient();
    const { data: created, error: authError } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (authError || !created.user) {
      return fail(
        authError && /already/i.test(authError.message)
          ? 'That email already has an account.'
          : (authError?.message ?? 'Could not create the account.'),
      );
    }
    const { error } = await supabase.from('users_profile').insert({
      id: created.user.id,
      name,
      short_name: short,
      role: 'member',
      function: parsed.data.function || null,
      work_email: email,
      is_lead: false,
      can_edit_weekly_links: false,
      sort_order: (a + b) / 2,
      is_active: true,
    });
    if (error) {
      await admin.auth.admin.deleteUser(created.user.id);
      return dbError(error);
    }
    const { error: pwError } = await supabase.rpc('admin_set_password_display', {
      p_user_id: created.user.id,
      p_password: password,
      p_key: key,
    });
    if (pwError) return dbError(pwError);
    return ok({ id: created.user.id, password });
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
    if (authError) return fail(authError.message);
    const supabase = await createClient();
    const { error } = await supabase.rpc('admin_set_password_display', { p_user_id: userId, p_password: password, p_key: key });
    if (error) return dbError(error);
    await createAdminClient()
      .from('activity_log')
      .insert({ actor_id: user.id, entity_type: 'users_profile', entity_id: userId, action: 'password_change', message: null });
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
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

/** "Test" button: one cheap authenticated call to the provider. Returns a plain result, never the key. */
export async function testIntegrationKey(input: z.input<typeof testInput>): Promise<ActionResult<{ message: string }>> {
  try {
    const parsed = testInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'settings.manageKeys');
    const { value } = await getSecret(parsed.data.key);
    if (!value) return fail('No key saved yet.');
    const req =
      parsed.data.key === 'groq'
        ? fetch('https://api.groq.com/openai/v1/models', {
            headers: { Authorization: `Bearer ${value}` },
            signal: AbortSignal.timeout(8000),
          })
        : fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {
            headers: { 'x-goog-api-key': value },
            signal: AbortSignal.timeout(8000),
          });
    const res = await req.catch(() => null);
    if (!res) return fail('No reply from the provider. Check the server has internet access.');
    if (res.ok) return ok({ message: 'Key works' });
    return fail(res.status === 401 || res.status === 403 ? 'The provider rejected this key.' : `The provider answered ${res.status}.`);
  } catch (err) {
    if (err instanceof AuthorityError) return fail(err.message);
    return fromUnknownError(err);
  }
}
