import Link from 'next/link';
import { requireHiring } from '@/lib/hiring/access';
import { PageHeader } from '@/components/shell/ShellContext';
import { HiringNav, Pill } from '@/components/hiring/shared';

export const metadata = { title: 'Candidates' };

export default async function CandidatesPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const sp = await searchParams;
  const { db, admin } = await requireHiring();
  const q = (sp.q ?? '').trim().replace(/[%,()]/g, ' ').slice(0, 80);
  let query = db.from('candidates').select('id, full_name, email, current_company, source, tags, applications(status, job_openings(title), opening_stages(name))').is('anonymised_at', null).order('created_at', { ascending: false }).limit(300);
  if (q) query = query.or(`full_name.ilike.%${q}%,email.ilike.%${q}%,current_company.ilike.%${q}%`);
  const { data } = await query;
  const rows = (data ?? []) as unknown as { id: string; full_name: string; email: string | null; current_company: string | null; source: string | null; tags: string[]; applications: { status: string; job_openings: { title: string }; opening_stages: { name: string } }[] }[];
  return (
    <>
      <PageHeader title="Candidates" subtitle="Everyone you can see" />
      <div className="grid gap-3">
        <HiringNav admin={admin} current="/hiring/candidates" />
        <form className="toolbar" role="search">
          <input className="inp" name="q" defaultValue={sp.q ?? ''} aria-label="Search candidates" placeholder="Search name, email or company" style={{ maxWidth: 320 }} />
          <button className="btn btn-sm" type="submit">
            Search
          </button>
          <span className="muted">{rows.length} shown</span>
        </form>
        <table className="tbl">
          <thead>
            <tr>
              <th>Name</th>
              <th>Company</th>
              <th>Openings</th>
              <th>Source</th>
              <th>Tags</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <Link href={`/hiring/candidates/${r.id}`}>{r.full_name}</Link>
                  <div className="muted small">{r.email}</div>
                </td>
                <td>{r.current_company}</td>
                <td>
                  {r.applications.map((a, i) => (
                    <div key={i}>
                      {a.job_openings.title} <Pill>{a.opening_stages.name}</Pill>
                    </div>
                  ))}
                </td>
                <td>{r.source}</td>
                <td>{r.tags.join(', ')}</td>
              </tr>
            ))}
            {!rows.length ? (
              <tr>
                <td colSpan={5} className="muted">
                  No candidates found.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </>
  );
}
