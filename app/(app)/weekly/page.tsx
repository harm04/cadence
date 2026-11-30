import { redirect } from 'next/navigation';
import { can } from '@/lib/auth/permissions';
import { requireStaff } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { weeklyTabLabel, weeklyTabSlug } from '@/components/shell/types';

/** /weekly opens the first tab the user may see: Admins and leads the first member by sort order, members their own. */
export default async function WeeklyIndex() {
  const user = await requireStaff();
  if (!can(user, 'weekly.viewAll')) redirect(`/weekly/${weeklyTabSlug(user.weeklyTab)}`);
  const supabase = await createClient();
  const { data } = await supabase
    .from('team_public')
    .select('short_name, weekly_tab')
    .eq('is_active', true)
    .order('sort_order')
    .limit(1)
    .maybeSingle();
  redirect(`/weekly/${weeklyTabSlug(data ? weeklyTabLabel(data) : user.weeklyTab)}`);
}
