import 'server-only';
import { AuthorityError, type TrackerEntryResource } from '@/lib/auth/permissions';
import { getCurrentStaff, type StaffUser } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { checkLink, UnsafeUrlError } from '@/lib/tracker/linkCheck';
import { fail, type ActionResult } from './result';

/** Helpers shared by the Server Action files. Server only. */

export type Supabase = Awaited<ReturnType<typeof createClient>>;

/** The signed-in staff member. Never redirects inside an action: a signed-out caller gets a message. */
export async function requireStaffAction(): Promise<StaffUser> {
  const user = await getCurrentStaff();
  if (!user) throw new AuthorityError('tracker.view', 'Your session has ended. Sign in again, then retry.');
  return user;
}

export interface EntryRef extends TrackerEntryResource {
  id: string;
  taskId: string;
}

export async function loadEntryRef(supabase: Supabase, entryId: string): Promise<EntryRef | null> {
  const { data: entry } = await supabase.from('tracker_entries').select('id, client_id, task_id').eq('id', entryId).maybeSingle();
  if (!entry) return null;
  const { data: owners } = await supabase.from('task_owners').select('user_id').eq('task_id', entry.task_id);
  return { id: entry.id, clientId: entry.client_id, taskId: entry.task_id, taskOwnerIds: (owners ?? []).map((o) => o.user_id) };
}

/** Postgres raises business-rule errors with a readable message; pass those through. */
export function dbError(error: { code?: string; message: string }): ActionResult<never> {
  if (['23514', '42501', 'P0001', '23505'].includes(error.code ?? '')) {
    if (error.code === '23505') return fail('That already exists.');
    return fail(error.message);
  }
  console.error(error);
  return fail('Something went wrong. Nothing was changed. Please try again.');
}

/**
 * Checks a proof link over HTTP, inserts it with the user's session (RLS
 * applies) and records the check result with the service role.
 */
export async function insertCheckedLink(
  supabase: Supabase,
  target: { tracker_entry_id: string } | { member_task_id: string },
  url: string,
  userId: string,
): Promise<ActionResult<{ id: string; status: number }>> {
  let status: number;
  try {
    status = await checkLink(url);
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
  const { error: checkError } = await createAdminClient()
    .from('evidence_links')
    .update({ http_status: status, last_checked_at: new Date().toISOString() })
    .eq('id', link.id);
  if (checkError) console.error(checkError);
  return { ok: true, data: { id: link.id, status } };
}
