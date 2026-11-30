import { requireCan } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { daysBetween, todayIst } from '@/lib/domain/dates';
import { mondayOf } from '@/lib/portal/model';
import { PageHeader } from '@/components/shell/ShellContext';
import { ViewOnlyBadge } from '@/components/ui/ViewOnlyBadge';
import { EntryCard } from '@/components/ops/EntryList';
import { Checklists } from '@/components/ops/Checklists';
import { BlockersCard } from '@/components/today/BlockersCard';

export const metadata = { title: 'Rules & blockers' };

/** Rules & blockers (spec 3.8): rules and checklists from the database, open blockers. */
export default async function RulesPage() {
  const user = await requireCan('rules.view');
  const supabase = await createClient();
  const today = todayIst();
  const [{ data: book, error }, { data: blockers }, { data: clients }, { data: team }] = await Promise.all([
    supabase.from('playbook_entries').select('id, kind, title, body, sort_order').in('kind', ['rule', 'checklist']).order('sort_order'),
    supabase.from('blockers').select('id, client_id, blocked_by, owner_id, status, since').is('resolved_at', null).order('since'),
    supabase.from('clients').select('id, client_code, name').is('archived_at', null).order('sort_order'),
    supabase.from('team_public').select('id, short_name').eq('is_active', true).order('sort_order'),
  ]);
  if (error) throw new Error(error.message);
  const editor = can(user, 'rules.edit');
  const byClient = new Map((clients ?? []).map((c) => [c.id, c]));
  const byPerson = new Map((team ?? []).map((p) => [p.id, p.short_name]));
  const rows = (blockers ?? []).map((b) => {
    const c = b.client_id ? byClient.get(b.client_id) : undefined;
    return {
      id: b.id,
      clientName: c?.name ?? null,
      clientCode: c?.client_code ?? null,
      blockedBy: b.blocked_by,
      owner: b.owner_id ? (byPerson.get(b.owner_id) ?? null) : null,
      ownerId: b.owner_id,
      status: b.status,
      days: Math.max(0, daysBetween(b.since, today)),
    };
  });
  const entries = (k: string) => (book ?? []).filter((e) => e.kind === k).map((e) => ({ id: e.id, title: e.title, body: e.body }));

  return (
    <>
      <PageHeader title="Rules & blockers" subtitle="How the tracker works, checklists and what is blocked" />
      {editor ? null : (
        <div className="ops-note">
          <ViewOnlyBadge /> <span className="small muted">An Admin edits rules and checklists. Anyone can add a blocker.</span>
        </div>
      )}
      <div className="rules-grid">
        <EntryCard kind="rule" title="Rules" entries={entries('rule')} editor={editor} numbered />
        <Checklists lists={entries('checklist')} editor={editor} weekStart={mondayOf(today)} />
      </div>
      <div style={{ marginTop: 16 }}>
        <BlockersCard
          rows={rows}
          clients={(clients ?? []).map((c) => ({ id: c.id, name: c.name }))}
          team={(team ?? []).map((p) => ({ id: p.id, name: p.short_name }))}
          editor={can(user, 'blockers.edit')}
          title="Blockers and handovers"
        />
      </div>
    </>
  );
}
