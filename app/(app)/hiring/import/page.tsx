import { adminOnlyPage, requireHiring } from '@/lib/hiring/access';
import { PageHeader } from '@/components/shell/ShellContext';
import { ImportWizard } from '@/components/hiring/ImportWizard';

export const metadata = { title: 'Import candidates' };

export default async function ImportPage({ searchParams }: { searchParams: Promise<{ opening?: string }> }) {
  const sp = await searchParams;
  const { db, admin } = await requireHiring();
  adminOnlyPage(admin);
  const [{ data: os }, { data: stages }] = await Promise.all([
    db.from('job_openings').select('id, title').neq('status', 'Closed').order('created_at', { ascending: false }),
    db.from('opening_stages').select('id, opening_id, name, kind, sort_order').order('sort_order'),
  ]);
  const openings = ((os ?? []) as { id: string; title: string }[]).map((o) => ({ ...o, stages: ((stages ?? []) as { id: string; opening_id: string; name: string; kind: string }[]).filter((s) => s.opening_id === o.id) }));
  return (
    <>
      <PageHeader title="Import candidates" subtitle="CSV or Google Sheet" />
      <ImportWizard openings={openings} initialOpening={sp.opening && openings.some((o) => o.id === sp.opening) ? sp.opening : null} />
    </>
  );
}
