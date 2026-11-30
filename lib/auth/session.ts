import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getPublicEnv } from '@/lib/env';
import { createClient } from '@/lib/supabase/server';
import { weeklyTabLabel } from '@/components/shell/types';
import { can, type Actor, type SimpleAction } from './permissions';

export interface StaffUser extends Actor {
  name: string;
  shortName: string;
  weeklyTab: string;
  function: string | null;
  avatarColor: string | null;
  chatSound: boolean;
}

/**
 * The signed-in staff member for this request, or null.
 * Cached per request, so layouts and pages can call it freely.
 */
export const getCurrentStaff = cache(async (): Promise<StaffUser | null> => {
  await cookies(); // per-request: never prerender a signed-in view
  if (!getPublicEnv()) return null;
  const supabase = await createClient();
  // Verified token claims: no extra Auth round trip when the project uses asymmetric signing keys.
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (!userId) return null;
  const user = { id: userId };

  const [{ data: profile }, { data: assignments }] = await Promise.all([
    supabase
      .from('team_public')
      .select('id, name, short_name, role, function, is_lead, can_edit_weekly_links, weekly_tab, is_active, avatar_color, chat_sound')
      .eq('id', user.id)
      .maybeSingle(),
    supabase.from('client_assignments').select('client_id').eq('user_id', user.id),
  ]);

  if (!profile || !profile.is_active) return null;

  return {
    id: profile.id,
    name: profile.name,
    shortName: profile.short_name,
    weeklyTab: weeklyTabLabel(profile),
    role: profile.role,
    function: profile.function,
    isLead: profile.is_lead,
    canEditWeeklyLinks: profile.can_edit_weekly_links,
    isActive: profile.is_active,
    avatarColor: profile.avatar_color,
    chatSound: profile.chat_sound,
    assignedClientIds: new Set((assignments ?? []).map((a) => a.client_id)),
  };
});

/** Use in staff pages and Server Actions. Sends signed-out visitors to /sign-in. */
export async function requireStaff(): Promise<StaffUser> {
  const user = await getCurrentStaff();
  if (!user) redirect('/sign-in');
  return user;
}

/** Use in pages that need an action (for example Today and Manage). Others get the 403 page. */
export async function requireCan(action: SimpleAction): Promise<StaffUser> {
  const user = await requireStaff();
  if (!can(user, action)) redirect('/forbidden');
  return user;
}
