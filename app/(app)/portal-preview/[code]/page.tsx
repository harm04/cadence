import { notFound } from 'next/navigation';
import { requireCan } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { PageHeader } from '@/components/shell/ShellContext';
import { PortalPreview } from '@/components/portal/PortalPreview';

export const metadata = { title: 'Client portal' };

export default async function PortalPreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ mode?: string }>;
}) {
  const [{ code }, { mode }] = await Promise.all([params, searchParams]);
  const user = await requireCan('portalPreview.view');
  if (!/^PXL-\d{3}$/.test(code)) notFound();
  const supabase = await createClient();
  const { data: clients } = await supabase.from('clients').select('name, client_code').is('archived_at', null).order('sort_order');
  const list = (clients ?? []).map((c) => ({ code: c.client_code, name: c.name }));
  const current = list.find((c) => c.code === code);
  if (!current) notFound();
  return (
    <>
      <PageHeader title="Client portal" subtitle={`${current.name} | ${current.code} | what this client sees`} />
      <PortalPreview clients={list} code={code} mode={mode === 'gate' ? 'gate' : 'site'} viewOnly={!can(user, 'clients.edit')} />
    </>
  );
}
