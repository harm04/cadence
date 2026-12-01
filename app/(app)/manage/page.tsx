import { requireCan } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { getIntegrations } from '@/lib/actions/manage';
import { ManageView } from '@/components/manage/ManageView';
import { CLIENT_COLUMNS, MEMBER_COLUMNS, TASK_COLUMNS, toManageClient, toManageMember, toManageTask } from '@/lib/manage/types';

export const metadata = { title: 'Manage' };

export default async function ManagePage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await requireCan('manage.view');
  const { tab } = await searchParams;
  const supabase = await createClient();
  // One round of parallel queries; archived and deactivated rows come along for the Restore lists.
  const [clients, tasks, phases, team, assignments, integrations] = await Promise.all([
    supabase.from('clients').select(`${CLIENT_COLUMNS}, archived_at`).order('client_code', { ascending: false }),
    supabase.from('tasks_master').select(`${TASK_COLUMNS}, archived_at`).order('phase_seq').order('sort_order'),
    supabase.from('phases_v').select('phase_seq, phase_code, phase_name').order('phase_seq'),
    supabase.from('team_public').select(`${MEMBER_COLUMNS}, is_active`).order('sort_order'),
    supabase.from('client_assignments').select('client_id, user_id'),
    getIntegrations(),
  ]);
  for (const r of [clients, tasks, phases, team, assignments]) if (r.error) throw new Error(`Could not load Manage: ${r.error.message}`);

  const allClients = clients.data ?? [];
  const allTasks = tasks.data ?? [];
  const allTeam = team.data ?? [];
  return (
    <ManageView
      tab={tab === 'tasks' || tab === 'team' ? tab : 'clients'}
      clients={allClients.filter((c) => !c.archived_at).map(toManageClient)}
      archivedClients={allClients.filter((c) => c.archived_at).map(toManageClient)}
      tasks={allTasks.filter((t) => !t.archived_at).map(toManageTask)}
      archivedTasks={allTasks.filter((t) => t.archived_at).map(toManageTask)}
      phases={(phases.data ?? []).map((p) => ({ seq: p.phase_seq, code: p.phase_code, name: p.phase_name }))}
      team={allTeam.filter((m) => m.is_active).map(toManageMember)}
      inactiveTeam={allTeam.filter((m) => !m.is_active).map(toManageMember)}
      assignments={(assignments.data ?? []).map((a) => ({ clientId: a.client_id, userId: a.user_id }))}
      integrations={integrations.ok ? integrations.data : []}
    />
  );
}
