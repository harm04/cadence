import { requireCan } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { todaySchema } from '@/lib/today/schema';
import { monthBadge } from '@/lib/tracker/model';
import { clientMonth, formatDay } from '@/lib/domain/dates';
import { PageHeader } from '@/components/shell/ShellContext';
import { TodayView } from '@/components/today/TodayView';

export const metadata = { title: 'Today' };

/** Today (spec 3.1, Admin): what needs the Admin today, all computed from the database. */
export default async function TodayPage() {
  const user = await requireCan('today.view');
  const supabase = await createClient();
  const [{ data, error }, { data: clients }, { data: team }] = await Promise.all([
    supabase.rpc('today_overview'),
    supabase.from('clients').select('id, client_code, name, onboarding_date').is('archived_at', null).order('sort_order'),
    supabase.from('team_public').select('id, short_name').eq('is_active', true).order('sort_order'),
  ]);
  if (error) throw new Error(error.message);
  const t = todaySchema.parse(data);
  const checks = (clients ?? []).flatMap((c) => {
    const b = monthBadge(c.onboarding_date, t.today);
    return b
      ? [{ code: c.client_code, name: c.name, month: clientMonth(c.onboarding_date, t.today), label: b.label, soon: b.kind === 'soon' }]
      : [];
  });
  return (
    <>
      <PageHeader title="Today" subtitle={`${formatDay(t.today)} | what needs you today, in order`} />
      <TodayView
        data={t}
        checks={checks}
        firstName={user.shortName}
        clients={(clients ?? []).map((c) => ({ id: c.id, name: c.name }))}
        team={(team ?? []).map((p) => ({ id: p.id, name: p.short_name }))}
      />
    </>
  );
}
