import Link from 'next/link';
import { requireHiring } from '@/lib/hiring/access';
import { PageHeader } from '@/components/shell/ShellContext';
import { fmtWhen } from '@/components/hiring/format';
import { HiringNav, Pill } from '@/components/hiring/shared';

export const metadata = { title: 'Interviews' };

export default async function InterviewsPage() {
  const { user, db, admin } = await requireHiring();
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const [{ data }, { data: mine }, { data: people }] = await Promise.all([
    db.from('interviews').select('id, starts_at, timezone, mode, status, application_id, opening_stages(name), applications(candidate_id, candidates(full_name), job_openings(title)), interview_panel(user_id)').gte('starts_at', since).order('starts_at').limit(200),
    db.from('scorecards').select('interview_id, submitted_at').eq('interviewer_id', user.id),
    db.from('team_public').select('id, name'),
  ]);
  const names = new Map(((people ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]));
  const done = new Set(((mine ?? []) as { interview_id: string; submitted_at: string | null }[]).filter((s) => s.submitted_at).map((s) => s.interview_id));
  const rows = (data ?? []) as unknown as { id: string; starts_at: string; timezone: string; mode: string | null; status: string; opening_stages: { name: string } | null; applications: { candidate_id: string; candidates: { full_name: string }; job_openings: { title: string } }; interview_panel: { user_id: string }[] }[];
  return (
    <>
      <PageHeader title="Interviews" subtitle="Last 7 days and upcoming" />
      <div className="grid gap-3">
        <HiringNav admin={admin} current="/hiring/interviews" />
        <table className="tbl">
          <thead>
            <tr>
              <th>Round</th>
              <th>When</th>
              <th>Candidate</th>
              <th>Opening</th>
              <th>Panel</th>
              <th>Status</th>
              <th>Your scorecard</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => {
              const onPanel = i.interview_panel.some((p) => p.user_id === user.id);
              return (
                <tr key={i.id}>
                  <td data-testid="interview-round">{i.opening_stages?.name ?? 'Interview'}</td>
                  <td>{fmtWhen(i.starts_at, i.timezone)}</td>
                  <td>
                    <Link href={`/hiring/candidates/${i.applications.candidate_id}?tab=interviews`}>{i.applications.candidates.full_name}</Link>
                  </td>
                  <td>{i.applications.job_openings.title}</td>
                  <td>{i.interview_panel.map((p) => names.get(p.user_id) ?? '').filter(Boolean).join(', ')}</td>
                  <td>
                    <Pill tone={i.status === 'Cancelled' || i.status === 'No show' ? 'bad' : 'neutral'}>{i.status}</Pill>
                  </td>
                  <td>{onPanel ? done.has(i.id) ? 'Submitted' : <Link href={`/hiring/candidates/${i.applications.candidate_id}?tab=scorecards`}>Fill in</Link> : ''}</td>
                </tr>
              );
            })}
            {!rows.length ? (
              <tr>
                <td colSpan={7} className="muted">
                  No interviews.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </>
  );
}
