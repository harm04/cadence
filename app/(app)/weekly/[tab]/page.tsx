import { notFound } from 'next/navigation';
import { can } from '@/lib/auth/permissions';
import { requireStaff } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { weeklyTableSchema } from '@/lib/weekly/schema';
import { monthOptions, monthStart } from '@/lib/weekly/model';
import { todayIst } from '@/lib/domain/dates';
import { weeklyTabLabel, weeklyTabSlug } from '@/components/shell/types';
import { WeeklyView, type WeeklyTabInfo } from '@/components/weekly/WeeklyView';

export const metadata = { title: 'Weekly tables' };

const MONTH = /^\d{4}-\d{2}$/;

export default async function WeeklyTabPage({
  params,
  searchParams,
}: {
  params: Promise<{ tab: string }>;
  searchParams: Promise<{ m?: string }>;
}) {
  const [{ tab }, { m }] = await Promise.all([params, searchParams]);
  const user = await requireStaff();
  const supabase = await createClient();
  const today = todayIst();
  const month = m && MONTH.test(m) ? `${m}-01` : monthStart(today);

  const [{ data: team }, { data: clients }, { data: assignments }] = await Promise.all([
    supabase
      .from('team_public')
      .select('id, short_name, weekly_tab, avatar_color, role, sort_order')
      .eq('is_active', true)
      .order('sort_order'),
    supabase.from('clients').select('id, client_code, name').order('sort_order'),
    supabase.from('client_assignments').select('user_id, client_id'),
  ]);

  // Tabs in sort order; people who share a weekly tab label become one tab.
  const tabs: WeeklyTabInfo[] = [];
  for (const p of team ?? []) {
    const label = weeklyTabLabel(p);
    const slug = weeklyTabSlug(label);
    let t = tabs.find((x) => x.slug === slug);
    if (!t) {
      t = { label, slug, members: [], count: null };
      tabs.push(t);
    }
    t.members.push({ id: p.id, short: p.short_name, color: p.avatar_color, isAdmin: p.role === 'admin' });
  }
  const current = tabs.find((t) => t.slug === tab);
  if (!current) notFound();
  const memberIds = current.members.map((x) => x.id);
  if (!can(user, 'weekly.view', { memberIds })) notFound();

  const showTabs = can(user, 'weekly.viewAll');
  const visibleTabs = showTabs ? tabs : [current];
  const results = await Promise.all(
    visibleTabs.map((t) => supabase.rpc('weekly_table', { p_member_ids: t.members.map((x) => x.id), p_month: month })),
  );
  let table = null;
  for (const [i, t] of visibleTabs.entries()) {
    const res = results[i];
    if (!res || res.error) {
      if (t.slug === current.slug) throw new Error(`Could not load the weekly table: ${res?.error?.message ?? 'no reply'}`);
      continue;
    }
    const parsed = weeklyTableSchema.parse(res.data);
    t.count = parsed.entries.length + parsed.own.length;
    if (t.slug === current.slug) table = parsed;
  }
  if (!table) throw new Error('Could not load the weekly table.');

  const assignedByMember: Record<string, string[]> = {};
  for (const a of assignments ?? []) (assignedByMember[a.user_id] ??= []).push(a.client_id);

  return (
    <WeeklyView
      key={`${current.slug}:${month}`}
      tabs={visibleTabs}
      showTabs={showTabs}
      current={current}
      month={month}
      months={monthOptions(today, 3, 2)}
      initial={table}
      clients={(clients ?? []).map((c) => ({ id: c.id, code: c.client_code, name: c.name }))}
      assignedByMember={assignedByMember}
    />
  );
}
