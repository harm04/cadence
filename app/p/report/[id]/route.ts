import { NextResponse } from 'next/server';
import { getPortalSession, portalReportTarget, signedReportUrl } from '@/lib/portal/data';
import { html } from '@/lib/portal/http';
import { renderNotice } from '@/lib/portal/render';

export const dynamic = 'force-dynamic';

/** Opens one of the signed-in client's visible reports through a short-lived signed link. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getPortalSession();
  if (!session) return NextResponse.redirect(new URL('/p/sign-in', request.url), 303);
  const notFound = () => html(renderNotice('Report not found', 'This report is not available. It may have been moved or hidden.'), 404);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return notFound();
  const target = await portalReportTarget(session.clientId, id);
  if (!target) return notFound();
  const download = new URL(request.url).searchParams.get('download') === '1';
  if (target.path) {
    const signed = await signedReportUrl(target.path, download ? target.name : null);
    if (!signed) return notFound();
    return NextResponse.redirect(signed, 303);
  }
  if (target.url) return NextResponse.redirect(target.url, 303);
  return notFound();
}
