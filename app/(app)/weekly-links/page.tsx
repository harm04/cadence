import { requireCan } from '@/lib/auth/session';
import { loadWeeklyLinks } from '@/lib/actions/weeklyLinks';
import { WeeklyLinksView } from '@/components/weeklyLinks/WeeklyLinksView';

export const metadata = { title: 'Weekly links' };

export default async function WeeklyLinksPage() {
  await requireCan('weeklyLinks.view');
  const res = await loadWeeklyLinks();
  if (!res.ok) throw new Error(res.error);
  return <WeeklyLinksView initial={res.data} />;
}
