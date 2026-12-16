import { requireCan } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { formatInTimeZone } from 'date-fns-tz';
import { IST } from '@/lib/domain/dates';
import { JOB_KEYS, JOBS, nextRun, runStatus, summaryLine } from '@/lib/ops/schedule';
import { PageHeader } from '@/components/shell/ShellContext';
import { ViewOnlyBadge } from '@/components/ui/ViewOnlyBadge';
import { EntryCard } from '@/components/ops/EntryList';
import { JobsCard } from '@/components/ops/JobsCard';
import { SlackCard } from '@/components/ops/SlackCard';
import { createAdminClient } from '@/lib/supabase/admin';
import { SLACK_COLUMNS, slackSettingsFromRow } from '@/lib/ops/slack';

export const metadata = { title: 'Ops & playbook' };

const when = (iso: string) => formatInTimeZone(new Date(iso), IST, 'd MMM, h:mm a');

/** Ops & playbook (spec 3.8): the 6 jobs from job_runs, broken proof links, the playbook. */
export default async function OpsPage() {
  const user = await requireCan('ops.view');
  const supabase = await createClient();
  const now = new Date();
  const [runs, { data: links }, { data: book, error }] = await Promise.all([
    Promise.all(
      JOB_KEYS.map((k) =>
        supabase
          .from('job_runs')
          .select('job_key, started_at, finished_at, ok, summary')
          .eq('job_key', k)
          .order('started_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ),
    ),
    supabase
      .from('evidence_links')
      .select('id, url, http_status, last_checked_at, tracker_entries(clients(name), tasks_master(title)), member_tasks(title)')
      .in('http_status', [404, 410])
      .order('last_checked_at', { ascending: false })
      .limit(50),
    supabase.from('playbook_entries').select('id, title, body, sort_order').eq('kind', 'playbook').order('sort_order'),
  ]);
  if (error) throw new Error(error.message);
  const editor = can(user, 'ops.edit');
  // Booleans only. Missing row or columns (migration not run) read as ON. Admins only.
  const slack = can(user, 'settings.manageKeys')
    ? slackSettingsFromRow((await createAdminClient().from('app_settings').select(SLACK_COLUMNS).eq('id', 1).maybeSingle()).data as Record<string, unknown> | null)
    : null;
  const jobs = JOB_KEYS.map((k, i) => {
    const r = runs[i]?.data ?? null;
    return {
      key: k,
      label: JOBS[k].label,
      what: JOBS[k].what,
      when: JOBS[k].when,
      status: runStatus(r),
      lastRun: r ? when(r.started_at) : null,
      nextRun: when(nextRun(k, now).toISOString()),
      summary: r ? summaryLine(r.summary) : '',
    };
  });
  type Embedded = { clients: { name: string } | null; tasks_master: { title: string } | null } | null;
  const broken = (links ?? []).map((l) => {
    const e = l.tracker_entries as unknown as Embedded;
    const m = l.member_tasks as unknown as { title: string } | null;
    return {
      id: l.id,
      url: l.url,
      code: l.http_status ?? 0,
      where: e?.clients?.name ?? 'Weekly task',
      title: e?.tasks_master?.title ?? m?.title ?? '',
      checked: l.last_checked_at,
    };
  });

  return (
    <>
      <PageHeader title="Ops & playbook" subtitle="Everything that runs on its own, and what to do when something breaks" />
      {editor ? null : (
        <div className="ops-note">
          <ViewOnlyBadge /> <span className="small muted">An Admin runs jobs and edits the playbook.</span>
        </div>
      )}
      <div className="ops-grid">
        <div className="grid gap-4" style={{ alignContent: 'start' }}>
          {slack ? <SlackCard initial={slack} /> : null}
          <JobsCard jobs={jobs} editor={editor} />
        </div>
        <section className="card">
          <div className="card-head">
            <span>Proof links not loading</span>
            <span className="cnt2">{broken.length}</span>
          </div>
          <div className="card-body" id="brokenList">
            {broken.length === 0 ? <p className="small muted">Every checked link loads</p> : null}
            {broken.map((b) => (
              <div className="jrow" key={b.id}>
                <span className="dotx w" aria-hidden />
                <div className="flex-1">
                  <div className="jt1">
                    {b.where}
                    {b.title ? ` | ${b.title}` : ''}
                  </div>
                  <p className="jt2">
                    <a className="lnk" href={b.url} target="_blank" rel="noopener noreferrer">
                      {b.url.replace(/^https?:\/\//, '').slice(0, 52)}
                    </a>{' '}
                    | {b.code ? `returns ${b.code}` : 'no answer'}
                    {b.checked ? ` | checked ${when(b.checked)}` : ''}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>
        <EntryCard
          kind="playbook"
          title="Playbook"
          entries={(book ?? []).map((e) => ({ id: e.id, title: e.title, body: e.body }))}
          editor={editor}
        />
      </div>
    </>
  );
}
