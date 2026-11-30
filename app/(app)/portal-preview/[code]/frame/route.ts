import { getCurrentStaff } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { maskEmail } from '@/lib/domain/mask';
import { createAdminClient } from '@/lib/supabase/admin';
import { loadPortalModel } from '@/lib/portal/data';
import { html } from '@/lib/portal/http';
import { renderGate, renderNotice, renderPortal } from '@/lib/portal/render';

export const dynamic = 'force-dynamic';

/** The portal exactly as the client sees it, for staff preview. Members see the portal email masked. */
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const user = await getCurrentStaff();
  if (!user || !can(user, 'portalPreview.view'))
    return html(renderNotice('No access', 'Sign in to Cadence to preview client portals.'), 403);
  if (!/^PXL-\d{3}$/.test(code)) return html(renderNotice('Client not found', 'Pick a client from the list.'), 404);

  const admin = createAdminClient();
  const { data: client } = await admin
    .from('clients')
    .select('id, name, portal_email')
    .eq('client_code', code)
    .is('archived_at', null)
    .maybeSingle();
  if (!client) return html(renderNotice('Client not found', 'Pick a client from the list.'), 404);

  const editor = can(user, 'clients.edit');
  const email = client.portal_email ? (editor ? client.portal_email : maskEmail(client.portal_email)) : '';
  const mode = new URL(request.url).searchParams.get('mode');
  if (mode === 'gate') return html(renderGate({ preview: { email }, name: client.name }));

  const model = await loadPortalModel(client.id);
  if (!model) return html(renderNotice('Client not found', 'Pick a client from the list.'), 404);
  return html(
    renderPortal(model, {
      signedInAs: email || 'the client (no portal email yet)',
      reportHref: (id, download) => `/portal-preview/${code}/report/${id}${download ? '?download=1' : ''}`,
      signOutAction: null,
      autoRefresh: true,
    }),
  );
}
