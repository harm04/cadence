'use server';

import { z } from 'zod';
import { AuthorityError, assertCan, type TrackerEntryResource } from '@/lib/auth/permissions';
import { getCurrentStaff } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { entryDetailSchema, type EntryDetail } from '@/lib/tracker/schema';
import { checkLink, UnsafeUrlError } from '@/lib/tracker/linkCheck';
import { trackerGridSchema, type RawGrid } from '@/lib/tracker/schema';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from './result';

/**
 * Tracker and task drawer Server Actions (spec 2.5, 2.6, 3.2).
 * Every action: zod-validates its input, loads the signed-in staff member,
 * calls assertCan from lib/auth/permissions.ts, then writes with the user's
 * own Supabase session so Postgres RLS checks the same rule again.
 */

const uuid = z.string().uuid();
const trackerStatus = z.enum(['Done', 'Due', 'NA']).nullable();

type Supabase = Awaited<ReturnType<typeof createClient>>;

/** The signed-in staff member. Never redirects inside an action: a signed-out caller gets a message. */
async function requireStaff() {
  const user = await getCurrentStaff();
  if (!user) throw new AuthorityError('tracker.view', 'Your session has ended. Sign in again, then retry.');
  return user;
}

interface EntryRef extends TrackerEntryResource {
  id: string;
  taskId: string;
}

async function loadEntry(supabase: Supabase, entryId: string): Promise<EntryRef | null> {
  const { data: entry } = await supabase.from('tracker_entries').select('id, client_id, task_id').eq('id', entryId).maybeSingle();
  if (!entry) return null;
  const { data: owners } = await supabase.from('task_owners').select('user_id').eq('task_id', entry.task_id);
  return {
    id: entry.id,
    clientId: entry.client_id,
    taskId: entry.task_id,
    taskOwnerIds: (owners ?? []).map((o) => o.user_id),
  };
}

/** Postgres raises business-rule errors with a readable message; pass those through. */
function dbError(error: { code?: string; message: string }): ActionResult<never> {
  if (error.code === '23514' || error.code === '42501' || error.code === 'P0001') return fail(error.message);
  console.error(error);
  return fail('Something went wrong. Nothing was changed. Please try again.');
}

async function detailFor(supabase: Supabase, clientId: string, taskId: string): Promise<ActionResult<EntryDetail>> {
  const { data, error } = await supabase.rpc('entry_detail', { p_client_id: clientId, p_task_id: taskId });
  if (error) return dbError(error);
  if (!data) return fail('That Tracker cell no longer exists.');
  const parsed = entryDetailSchema.safeParse(data);
  if (!parsed.success) {
    console.error(parsed.error);
    return fail('Could not read this task. Please reload the page.');
  }
  return ok(parsed.data);
}

/** Whole grid in one round trip (used for the first load and after proof link changes). */
export async function loadTrackerGrid(): Promise<ActionResult<RawGrid>> {
  try {
    await requireStaff();
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('tracker_grid');
    if (error) return dbError(error);
    return ok(trackerGridSchema.parse(data));
  } catch (err) {
    return fromUnknownError(err);
  }
}

const cellInput = z.object({ clientId: uuid, taskId: uuid });

export async function getEntryDetail(input: z.input<typeof cellInput>): Promise<ActionResult<EntryDetail>> {
  try {
    const parsed = cellInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaff();
    assertCan(user, 'tracker.view');
    const supabase = await createClient();
    return await detailFor(supabase, parsed.data.clientId, parsed.data.taskId);
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Runs an Admin-only update on one entry and returns the fresh drawer data. */
async function adminUpdate(
  entryId: string,
  action: 'tracker.setStatus' | 'tracker.setAdminApproval' | 'tracker.edit',
  patch: {
    status?: 'Done' | 'Due' | 'NA' | null;
    admin_approval?: 'Approved' | 'Redo' | null;
    notes?: string | null;
    client_visible?: boolean;
  },
): Promise<ActionResult<EntryDetail>> {
  const user = await requireStaff();
  assertCan(user, action);
  const supabase = await createClient();
  const entry = await loadEntry(supabase, entryId);
  if (!entry) return fail('That Tracker cell no longer exists.');
  const { error } = await supabase.from('tracker_entries').update(patch).eq('id', entryId);
  if (error) return dbError(error);
  return detailFor(supabase, entry.clientId, entry.taskId);
}

const statusInput = z.object({ entryId: uuid, status: trackerStatus });

/** Status menu: Due, Done, NA or Clear. "Mark it as due" and "Eliminate from table" (NA) use this too. */
export async function setTrackerStatus(input: z.input<typeof statusInput>): Promise<ActionResult<EntryDetail>> {
  try {
    const parsed = statusInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    return await adminUpdate(parsed.data.entryId, 'tracker.setStatus', { status: parsed.data.status });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const adminInput = z.object({ entryId: uuid, value: z.enum(['Approved', 'Redo']).nullable() });

/** Admin approval. Approved needs lead approval first and marks the cell Done (database rule). */
export async function setAdminApproval(input: z.input<typeof adminInput>): Promise<ActionResult<EntryDetail>> {
  try {
    const parsed = adminInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    return await adminUpdate(parsed.data.entryId, 'tracker.setAdminApproval', { admin_approval: parsed.data.value });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const leadInput = z.object({ entryId: uuid, value: z.enum(['Pending', 'Approved', 'Redo']).nullable() });

/** Lead approval: leads on clients assigned to them, or an Admin. */
export async function setLeadApproval(input: z.input<typeof leadInput>): Promise<ActionResult<EntryDetail>> {
  try {
    const parsed = leadInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaff();
    const supabase = await createClient();
    const entry = await loadEntry(supabase, parsed.data.entryId);
    if (!entry) return fail('That Tracker cell no longer exists.');
    assertCan(user, 'tracker.setLeadApproval', entry);
    const { error } = await supabase.rpc('set_lead_approval', { p_entry_id: entry.id, p_value: parsed.data.value });
    if (error) return dbError(error);
    return await detailFor(supabase, entry.clientId, entry.taskId);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const visibleInput = z.object({ entryId: uuid, visible: z.boolean() });

/** Client-visible for this one client's cell (does not change the other clients). */
export async function setClientVisible(input: z.input<typeof visibleInput>): Promise<ActionResult<EntryDetail>> {
  try {
    const parsed = visibleInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    return await adminUpdate(parsed.data.entryId, 'tracker.edit', { client_visible: parsed.data.visible });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const notesInput = z.object({ entryId: uuid, notes: z.string().max(5000, 'Notes can be at most 5,000 characters.') });

export async function saveNotes(input: z.input<typeof notesInput>): Promise<ActionResult<EntryDetail>> {
  try {
    const parsed = notesInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const notes = parsed.data.notes.trim();
    return await adminUpdate(parsed.data.entryId, 'tracker.edit', { notes: notes === '' ? null : notes });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const linkInput = z.object({
  entryId: uuid,
  url: z
    .string()
    .trim()
    .min(1, 'Paste a link first.')
    .max(2000, 'That link is too long.')
    .regex(/^https?:\/\//i, 'Links must start with http:// or https://.'),
});

/** Adds a proof link, then checks it over HTTP and stores the status code. */
export async function addEvidenceLink(input: z.input<typeof linkInput>): Promise<ActionResult<EntryDetail>> {
  try {
    const parsed = linkInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaff();
    const supabase = await createClient();
    const entry = await loadEntry(supabase, parsed.data.entryId);
    if (!entry) return fail('That Tracker cell no longer exists.');
    assertCan(user, 'evidence.add', { kind: 'trackerEntry', ...entry });

    let status: number;
    try {
      status = await checkLink(parsed.data.url);
    } catch (err) {
      if (err instanceof UnsafeUrlError) return fail(err.message, { url: err.message });
      throw err;
    }

    const { data: link, error } = await supabase
      .from('evidence_links')
      .insert({ tracker_entry_id: entry.id, url: parsed.data.url, added_by: user.id })
      .select('id')
      .single();
    if (error) return dbError(error);

    // Only the server records the check result (see guard_evidence_links in schema.sql).
    const admin = createAdminClient();
    const { error: checkError } = await admin
      .from('evidence_links')
      .update({ http_status: status, last_checked_at: new Date().toISOString() })
      .eq('id', link.id);
    if (checkError) console.error(checkError);

    return await detailFor(supabase, entry.clientId, entry.taskId);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const removeInput = z.object({ linkId: uuid });

export async function removeEvidenceLink(input: z.input<typeof removeInput>): Promise<ActionResult<EntryDetail>> {
  try {
    const parsed = removeInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaff();
    const supabase = await createClient();
    const { data: link } = await supabase
      .from('evidence_links')
      .select('id, added_by, tracker_entry_id')
      .eq('id', parsed.data.linkId)
      .maybeSingle();
    if (!link || !link.tracker_entry_id) return fail('That link was already removed.');
    const entry = await loadEntry(supabase, link.tracker_entry_id);
    if (!entry) return fail('That Tracker cell no longer exists.');
    assertCan(user, 'evidence.remove', { addedBy: link.added_by, target: { kind: 'trackerEntry', ...entry } });
    const { error } = await supabase.from('evidence_links').delete().eq('id', link.id);
    if (error) return dbError(error);
    return await detailFor(supabase, entry.clientId, entry.taskId);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const commentInput = z.object({
  entryId: uuid,
  message: z.string().trim().min(1, 'Write a comment first.').max(2000, 'Comments can be at most 2,000 characters.'),
});

/** Any staff member may comment on a task (spec 4). */
export async function addComment(input: z.input<typeof commentInput>): Promise<ActionResult<EntryDetail>> {
  try {
    const parsed = commentInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaff();
    assertCan(user, 'task.comment');
    const supabase = await createClient();
    const entry = await loadEntry(supabase, parsed.data.entryId);
    if (!entry) return fail('That Tracker cell no longer exists.');
    const { error } = await supabase.from('activity_log').insert({
      actor_id: user.id,
      entity_type: 'tracker_entries',
      entity_id: entry.id,
      action: 'comment',
      message: parsed.data.message,
    });
    if (error) return dbError(error);
    return await detailFor(supabase, entry.clientId, entry.taskId);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const cellStatusInput = z.object({ clientId: uuid, taskId: uuid, status: trackerStatus });

/** Inline status change from a Tracker cell (Admin only). */
export async function setCellStatus(input: z.input<typeof cellStatusInput>): Promise<ActionResult<EntryDetail>> {
  try {
    const parsed = cellStatusInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaff();
    assertCan(user, 'tracker.setStatus');
    const supabase = await createClient();
    const { data: entry, error } = await supabase
      .from('tracker_entries')
      .update({ status: parsed.data.status })
      .eq('client_id', parsed.data.clientId)
      .eq('task_id', parsed.data.taskId)
      .select('id')
      .maybeSingle();
    if (error) return dbError(error);
    if (!entry) return fail('That Tracker cell no longer exists.');
    return await detailFor(supabase, parsed.data.clientId, parsed.data.taskId);
  } catch (err) {
    return fromUnknownError(err);
  }
}
