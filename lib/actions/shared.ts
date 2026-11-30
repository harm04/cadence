import 'server-only';
import { AuthorityError, type TrackerEntryResource } from '@/lib/auth/permissions';
import { getCurrentStaff, type StaffUser } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { after } from 'next/server';
import { assertPublicUrl, checkLink, UnsafeUrlError } from '@/lib/tracker/linkCheck';
import { fail, type ActionResult } from './result';

/** Helpers shared by the Server Action files. Server only. */

export type Supabase = Awaited<ReturnType<typeof createClient>>;

/** The signed-in staff member. Never redirects inside an action: a signed-out caller gets a message. */
export async function requireStaffAction(): Promise<StaffUser> {
  const user = await getCurrentStaff();
  if (!user) throw new AuthorityError('tracker.view', 'Session expired, sign in again. Reload the page to sign in; nothing was changed.');
  return user;
}

export interface EntryRef extends TrackerEntryResource {
  id: string;
  taskId: string;
}

/** Entry, client, task and task owners in one round trip (entry_ref RPC, RLS applies). */
export async function loadEntryRef(supabase: Supabase, entryId: string): Promise<EntryRef | null> {
  const { data } = await supabase.rpc('entry_ref', { p_entry_id: entryId });
  const ref = data as { id: string; clientId: string; taskId: string; ownerIds: string[] } | null;
  if (!ref) return null;
  return { id: ref.id, clientId: ref.clientId, taskId: ref.taskId, taskOwnerIds: ref.ownerIds ?? [] };
}

/**
 * Postgres errors as a sentence a person can act on. Our own business-rule
 * errors (raise exception ... P0001 / check_violation) are already written for
 * people and pass through; raw driver text such as "permission denied for
 * function ..." or "violates check constraint" never reaches the screen.
 */
export function dbError(error: { code?: string; message: string }): ActionResult<never> {
  const code = error.code ?? '';
  const msg = error.message ?? '';
  if (code === '23505') return fail('That already exists.');
  if (code === '42501' || /permission denied|row-level security/i.test(msg)) {
    if (/^(Only|Authority|You )/.test(msg)) return fail(msg);
    console.error(error);
    return fail('You do not have permission to make that change.');
  }
  if (code === '23514' || code === 'P0001' || code === '22023' || code === 'P0002') {
    if (/violates check constraint|violates/i.test(msg)) {
      console.error(error);
      return fail('That value is not allowed here. Nothing was changed.');
    }
    return fail(msg);
  }
  if (code === '23503') return fail('That item is used elsewhere or no longer exists. Reload the page.');
  if (code === '22001') return fail('That text is too long.');
  console.error(error);
  return fail('Something went wrong. Nothing was changed. Please try again.');
}

/**
 * Adds a proof link (QA round 1, items 4 and 31): the address is checked for
 * safety first (public http(s) only), the row is inserted with the user's
 * session (RLS applies) and the answer goes back at once. The slower HTTP
 * check runs after the response and records its status with the service
 * role; Realtime then updates every open Tracker, drawer and weekly table.
 */
export async function insertCheckedLink(
  supabase: Supabase,
  target: { tracker_entry_id: string } | { member_task_id: string },
  url: string,
  userId: string,
): Promise<ActionResult<{ id: string }>> {
  try {
    await assertPublicUrl(url);
  } catch (err) {
    if (err instanceof UnsafeUrlError) return fail(err.message, { url: err.message });
    throw err;
  }
  const { data: link, error } = await supabase
    .from('evidence_links')
    .insert({ ...target, url, added_by: userId })
    .select('id')
    .single();
  if (error) return dbError(error);
  after(() => recordLinkCheck(link.id, url));
  return { ok: true, data: { id: link.id } };
}

/** Stores the HTTP status of a proof link. Only the server writes it (guard_evidence_links). */
export async function recordLinkCheck(linkId: string, url: string): Promise<void> {
  let status = 0;
  try {
    status = await checkLink(url);
  } catch {
    status = 0;
  }
  const { error } = await createAdminClient()
    .from('evidence_links')
    .update({ http_status: status, last_checked_at: new Date().toISOString() })
    .eq('id', linkId);
  if (error) console.error(error);
}
