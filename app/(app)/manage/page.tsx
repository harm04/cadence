import { requireCan } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { getIntegrations } from '@/lib/actions/manage';
import { ManageView } from '@/components/manage/ManageView';

export const metadata = { title: 'Manage' };

export default async function ManagePage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await requireCan('manage.view');
  const { tab } = await searchParams;
  const supabase = await createClient();
  const [clients, tasks, phases, team, assignments, integrations] = await Promise.all([
    supabase
      .from('clients')
      .select('id, client_code, name, client_type, status_new_old, onboarding_date, portal_email, sheet_url, drive_url')
      .is('archived_at', null)
      .order('sort_order'),
    supabase
      .from('tasks_master')
      .select('id, task_code, phase_seq, title, owner_label, when_rule, offset_days, offset_end_days, client_visible')
      .is('archived_at', null)
      .order('phase_seq')
      .order('sort_order'),
    supabase.from('phases_v').select('phase_seq, phase_code, phase_name').order('phase_seq'),
    supabase
      .from('team_public')
      .select('id, name, short_name, function, work_email, role, is_lead, avatar_color')
      .eq('is_active', true)
      .order('sort_order'),
    supabase.from('client_assignments').select('client_id, user_id'),
    getIntegrations(),
  ]);
  for (const r of [clients, tasks, phases, team, assignments]) if (r.error) throw new Error(`Could not load Manage: ${r.error.message}`);

  return (
    <ManageView
      tab={tab === 'tasks' || tab === 'team' ? tab : 'clients'}
      clients={(clients.data ?? []).map((c) => ({
        id: c.id,
        code: c.client_code,
        name: c.name,
        type: c.client_type,
        newOld: c.status_new_old,
        onboarding: c.onboarding_date,
        portalEmail: c.portal_email ?? '',
        sheetUrl: c.sheet_url ?? '',
        driveUrl: c.drive_url ?? '',
      }))}
      tasks={(tasks.data ?? []).map((t) => ({
        id: t.id,
        code: t.task_code,
        phaseSeq: t.phase_seq,
        title: t.title,
        owner: t.owner_label,
        when: t.when_rule,
        start: t.offset_days,
        end: t.offset_end_days,
        visible: t.client_visible,
      }))}
      phases={(phases.data ?? []).map((p) => ({ seq: p.phase_seq, code: p.phase_code, name: p.phase_name }))}
      team={(team.data ?? []).map((m) => ({
        id: m.id,
        name: m.name,
        short: m.short_name,
        function: m.function ?? '',
        email: m.work_email ?? '',
        isAdmin: m.role === 'admin',
        isLead: m.is_lead,
        color: m.avatar_color,
      }))}
      assignments={(assignments.data ?? []).map((a) => ({ clientId: a.client_id, userId: a.user_id }))}
      integrations={integrations.ok ? integrations.data : []}
    />
  );
}
