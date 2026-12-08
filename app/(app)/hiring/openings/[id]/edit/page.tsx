import { notFound } from 'next/navigation';
import { adminOnlyPage, requireHiring } from '@/lib/hiring/access';
import { PageHeader } from '@/components/shell/ShellContext';
import { OpeningForm, type OpeningValues } from '@/components/hiring/OpeningForm';
import { StagesEditor, type StageDraft } from '@/components/hiring/StagesEditor';

export const metadata = { title: 'Edit opening' };

export default async function EditOpeningPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { db, admin } = await requireHiring();
  adminOnlyPage(admin);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [{ data: o }, { data: deps }, { data: people }, { data: team }, { data: stages }, { data: tpls }, { data: comp }] = await Promise.all([
    db.from('job_openings').select('*').eq('id', id).maybeSingle(),
    db.from('hiring_departments').select('id, name').order('name'),
    db.from('team_public').select('id, name').eq('is_active', true).order('name'),
    db.from('opening_team').select('user_id, role').eq('opening_id', id),
    db.from('opening_stages').select('id, name, kind, scorecard_template_id, sla_days').eq('opening_id', id).order('sort_order'),
    db.from('scorecard_templates').select('id, name').order('name'),
    db.from('opening_comp').select('salary_min, salary_max').eq('opening_id', id).maybeSingle(),
  ]);
  if (!o) notFound();
  const t = (team ?? []) as { user_id: string; role: string }[];
  const initial: OpeningValues = {
    title: o.title,
    department_id: o.department_id,
    location: o.location ?? '',
    employment_type: o.employment_type,
    hiring_manager_id: o.hiring_manager_id,
    headcount: o.headcount,
    status: o.status,
    description: o.description ?? '',
    salary_min: comp?.salary_min ?? null,
    salary_max: comp?.salary_max ?? null,
    interviewer_ids: t.filter((x) => x.role === 'interviewer').map((x) => x.user_id),
    coordinator_ids: t.filter((x) => x.role === 'coordinator').map((x) => x.user_id),
  };
  return (
    <div className="grid gap-3">
      <PageHeader title={`Edit ${o.title}`} />
      <OpeningForm id={id} initial={initial} departments={deps ?? []} people={people ?? []} />
      <StagesEditor openingId={id} initial={(stages ?? []) as StageDraft[]} templates={tpls ?? []} />
    </div>
  );
}
