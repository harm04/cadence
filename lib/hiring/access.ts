import 'server-only';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { hdb, type HDb } from '@/lib/hiring/db';
import { loadSender } from '@/lib/hiring/sender';
import { senderReady } from '@/lib/hiring/senderGate';
import { createAdminClient } from '@/lib/supabase/admin';
import type { StaffUser } from '@/lib/auth/session';

/** Pages under /hiring: staff with a hiring role (or an Admin). Everyone else gets a 404, so the section does not even show up. */
export async function requireHiring(): Promise<{ user: StaffUser; db: HDb; admin: boolean; senderOk: boolean }> {
  const user = await requireStaff();
  const supabase = await createClient();
  const admin = user.role === 'admin';
  if (!admin) {
    const { data } = await supabase.rpc('has_hiring_access');
    if (data !== true) redirect('/forbidden');
  }
  const senderOk = senderReady(await loadSender(hdb(createAdminClient())));
  return { user, db: hdb(supabase), admin, senderOk };
}

export function adminOnlyPage(admin: boolean): void {
  if (!admin) redirect('/forbidden');
}
