import { NextResponse } from 'next/server';
import { getCurrentStaff } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { createAdminClient } from '@/lib/supabase/admin';
import { portalReportTarget, signedReportUrl } from '@/lib/portal/data';
import { html } from '@/lib/portal/http';
import { renderNotice } from '@/lib/portal/render';

export const dynamic = 'force-dynamic';

/** Opens a report from the portal preview, with the same visibility rules as the real portal. */
export async function GET(request: Request, { params }: { params: Promise<{ code: string; id: string }> }) {
  const { code, id } = await params;
  const user = await getCurrentStaff();
  if (!user || !can(user, 'portalPreview.view'))
    return html(renderNotice('No access', 'Sign in to Cadence to preview client portals.'), 403);
  const notFound = () => html(renderNotice('Report not found', 'This report is not visible in the portal.'), 404);
  if (!/^PXL-\d{3}$/.test(code) || !/^[0-9a-f-]{36}$/i.test(id)) return notFound();
  const admin = createAdminClient();
  const { data: client } = await admin.from('clients').select('id').eq('client_code', code).maybeSingle();
  if (!client) return notFound();
  const target = await portalReportTarget(client.id, id);
  if (!target) return notFound();
  const download = new URL(request.url).searchParams.get('download') === '1';
  if (target.path) {
    const signed = await signedReportUrl(target.path, download ? target.name : null);
    return signed ? NextResponse.redirect(signed, 303) : notFound();
  }
  return target.url ? NextResponse.redirect(target.url, 303) : notFound();
}
