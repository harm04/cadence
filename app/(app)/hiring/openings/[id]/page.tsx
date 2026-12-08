import { notFound } from 'next/navigation';
import { requireHiring } from '@/lib/hiring/access';
import { PageHeader } from '@/components/shell/ShellContext';
import { PipelineBoard } from '@/components/hiring/PipelineBoard';
import type { PipeApp, PipeStage } from '@/components/hiring/types';
import type { TemplateOption } from '@/components/hiring/BulkEmailComposer';

export const metadata = { title: 'Opening' };

export default async function OpeningPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ compose?: string; to?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { user, db, admin, senderOk } = await requireHiring();
  const [{ data: o }, { data: stages }, { data: apps }, { data: tpls }, { data: team }, { data: st }] = await Promise.all([
    db.from('job_openings').select('id, title, status').eq('id', id).maybeSingle(),
    db.from('opening_stages').select('id, name, kind, sla_days').eq('opening_id', id).order('sort_order'),
    db.from('applications').select('id, candidate_id, stage_id, status, stage_entered_at, applied_at, reject_reason, candidates(full_name, email, current_title, current_company, source, tags)').eq('opening_id', id).order('applied_at', { ascending: false }).limit(2000),
    db.from('email_templates').select('id, kind, name, subject, body, heading, button_label, button_link').order('name'),
    db.from('opening_team').select('role').eq('opening_id', id).eq('user_id', user.id),
    db.from('hiring_settings').select('rejection_delay_hours').eq('id', 1).maybeSingle(),
  ]);
  if (!o) notFound();
  const roles = ((team ?? []) as { role: string }[]).map((t) => t.role);
  const canMove = admin || roles.includes('hiring_manager') || roles.includes('coordinator');
  const rows: PipeApp[] = ((apps ?? []) as unknown as { id: string; candidate_id: string; stage_id: string; status: string; stage_entered_at: string; applied_at: string; reject_reason: string | null; candidates: { full_name: string; email: string | null; current_title: string | null; current_company: string | null; source: string | null; tags: string[] } }[]).map((a) => ({
    id: a.id,
    candidateId: a.candidate_id,
    stageId: a.stage_id,
    status: a.status,
    stageEnteredAt: a.stage_entered_at,
    appliedAt: a.applied_at,
    rejectReason: a.reject_reason,
    name: a.candidates.full_name,
    email: a.candidates.email,
    title: a.candidates.current_title,
    company: a.candidates.current_company,
    source: a.candidates.source,
    tags: a.candidates.tags ?? [],
  }));
  return (
    <>
      <PageHeader title={o.title} subtitle={`${rows.filter((r) => r.status === 'Active').length} active candidates`} />
      <PipelineBoard
        opening={o}
        stages={(stages ?? []) as PipeStage[]}
        apps={rows}
        templates={(tpls ?? []) as TemplateOption[]}
        canMove={canMove}
        admin={admin}
        senderOk={senderOk}
        rejectionDelayHours={(st?.rejection_delay_hours as number | undefined) ?? 24}
        compose={sp.compose && sp.to && canMove ? { kind: sp.compose, ids: sp.to.split(',').filter((x) => rows.some((r) => r.id === x)).slice(0, 50) } : null}
      />
    </>
  );
}
