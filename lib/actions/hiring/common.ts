import 'server-only';
import { z } from 'zod';
import { AuthorityError, assertCan, type HiringResource } from '@/lib/auth/permissions';
import { requireStaffAction } from '@/lib/actions/shared';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { hdb, type HDb } from '@/lib/hiring/db';
import { HiringError } from '@/lib/hiring/errors';
import type { StaffUser } from '@/lib/auth/session';

export const uuid = z.string().uuid('That record id is not valid.');

export interface Ctx {
  user: StaffUser;
  /** The signed-in user's session: RLS applies. */
  db: HDb;
  /** Service role. Use only after the permission check. */
  adb: HDb;
}

export async function ctx(): Promise<Ctx> {
  const user = await requireStaffAction();
  return { user, db: hdb(await createClient()), adb: hdb(createAdminClient()) };
}

const RANK = { hiring_manager: 3, coordinator: 2, interviewer: 1 } as const;

/** What this user is on an opening. Admins count as hiring manager everywhere. */
export async function roleOnOpening(c: Ctx, openingId: string): Promise<HiringResource> {
  if (c.user.role === 'admin') return { role: 'hiring_manager' };
  const { data } = await c.db.from('opening_team').select('role').eq('opening_id', openingId).eq('user_id', c.user.id);
  let best: HiringResource['role'] = null;
  for (const r of (data ?? []) as { role: keyof typeof RANK }[]) if (!best || RANK[r.role] > RANK[best]) best = r.role;
  return { role: best };
}

export async function openingOfApplication(c: Ctx, applicationId: string): Promise<{ openingId: string; candidateId: string; stageId: string; status: string }> {
  const { data } = await c.db.from('applications').select('opening_id, candidate_id, stage_id, status').eq('id', applicationId).maybeSingle();
  if (!data) throw new HiringError('That candidate was not found or you do not have access.');
  return { openingId: data.opening_id, candidateId: data.candidate_id, stageId: data.stage_id, status: data.status };
}

export function requireAdmin(user: StaffUser, what = 'change this'): void {
  if (user.role !== 'admin') throw new AuthorityError('hiring.manage', `Only an Admin can ${what}.`);
}

export async function settings(adb: HDb) {
  const { data } = await adb.from('hiring_settings').select('*').eq('id', 1).maybeSingle();
  return (data ?? { company_name: 'Our company', retention_months: 12, rejection_delay_hours: 24, offer_template: '', offer_validity_days: 7, stage_template: [] }) as {
    company_name: string;
    retention_months: number;
    rejection_delay_hours: number;
    offer_template: string;
    offer_validity_days: number;
    stage_template: { name: string; kind: string }[];
  };
}

export async function logEvent(c: Ctx, applicationId: string, kind: string, extra: { from?: string | null; to?: string | null; payload?: unknown } = {}) {
  await c.db.from('application_events').insert({
    application_id: applicationId,
    kind,
    from_stage: extra.from ?? null,
    to_stage: extra.to ?? null,
    payload: extra.payload ?? null,
    actor_id: c.user.id,
  });
}

/** Throws unless the user may do this on that opening. */
export async function gate(c: Ctx, action: 'hiring.view' | 'hiring.move' | 'hiring.email' | 'hiring.score', openingId: string): Promise<void> {
  assertCan(c.user, action, await roleOnOpening(c, openingId));
}

export const chunk = <T,>(xs: readonly T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
};
