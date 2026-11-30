import { requireCan } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { trackerGridSchema } from '@/lib/tracker/schema';
import { TrackerView } from '@/components/tracker/TrackerView';

export const metadata = { title: 'Tracker' };

const CODE = { client: /^PXL-\d{3}$/, task: /^TASK-\d{3}$/ };

export default async function TrackerPage({
  searchParams,
}: {
  searchParams: Promise<{ client?: string; task?: string; filter?: string }>;
}) {
  await requireCan('tracker.view');
  const { client, task, filter } = await searchParams;
  const supabase = await createClient();
  const [{ data, error }, { data: team }] = await Promise.all([
    supabase.rpc('tracker_grid'),
    supabase.from('team_public').select('id, short_name, avatar_color').eq('is_active', true).order('sort_order'),
  ]);
  if (error) throw new Error(`Could not load the Tracker: ${error.message}`);
  const grid = trackerGridSchema.parse(data);
  const initialCell =
    task && CODE.task.test(task) ? { clientCode: client && CODE.client.test(client) ? client : null, taskCode: task } : null;

  return (
    <TrackerView
      initial={grid}
      team={(team ?? []).map((m) => ({ id: m.id, short: m.short_name, color: m.avatar_color }))}
      initialCell={initialCell}
      initialStatus={filter === 'overdue' ? 'Overdue' : null}
    />
  );
}
