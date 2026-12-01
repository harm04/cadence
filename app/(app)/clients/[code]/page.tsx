import { notFound } from 'next/navigation';
import { can } from '@/lib/auth/permissions';
import { requireCan } from '@/lib/auth/session';
import { clientMonth, formatDay } from '@/lib/domain/dates';
import { maskEmail, maskUrl } from '@/lib/domain/mask';
import { client360Schema } from '@/lib/reports/schema';
import { normalizeServices } from '@/lib/clients/services';
import { createClient } from '@/lib/supabase/server';
import { PageHeader } from '@/components/shell/ShellContext';
import { Client360View } from '@/components/clients/Client360View';

export const metadata = { title: 'Client 360' };

export default async function ClientPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^PXL-\d{3}$/.test(code)) notFound();
  const supabase = await createClient();
  // Session, the client list and the team load together; only Client 360 itself waits for the id (QA item 14).
  const [user, { data: all }, { data: team }] = await Promise.all([
    requireCan('clients.view'),
    supabase.from('clients').select('id, client_code, name').is('archived_at', null).order('sort_order'),
    supabase.from('team_public').select('id, short_name, role').eq('is_active', true).order('sort_order'),
  ]);
  const client = (all ?? []).find((c) => c.client_code === code);
  if (!client) notFound();
  const { data, error } = await supabase.rpc('client_360', { p_client_id: client.id });
  if (error) throw new Error(`Could not load Client 360: ${error.message}`);
  const c360 = client360Schema.parse(data);
  const editor = can(user, 'clients.edit');
  const { data: svc } = await supabase.from('clients').select('services').eq('id', client.id).maybeSingle();
  const services = normalizeServices(svc?.services);
  // Members see the portal email and links masked (spec 3.6). The full values never reach their browser.
  if (!editor) {
    c360.client.portalEmail = maskEmail(c360.client.portalEmail);
    c360.client.sheetUrl = c360.client.sheetUrl ? maskUrl(c360.client.sheetUrl) : null;
    c360.client.driveUrl = c360.client.driveUrl ? maskUrl(c360.client.driveUrl) : null;
  }
  return (
    <>
      <PageHeader
        title="Client 360"
        subtitle={`${c360.client.name} | ${c360.client.code} | onboarded ${formatDay(c360.client.onboarding)} | month ${clientMonth(c360.client.onboarding)}`}
      />
      <Client360View
        data={c360}
        editor={editor}
        services={services}
        clients={(all ?? []).map((x) => ({ code: x.client_code, name: x.name }))}
        members={(team ?? []).filter((m) => m.role !== 'admin').map((m) => ({ id: m.id, short: m.short_name }))}
      />
    </>
  );
}
