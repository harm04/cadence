import { NextResponse } from 'next/server';
import { getPortalSession, loadPortalModel } from '@/lib/portal/data';
import { html } from '@/lib/portal/http';
import { renderNotice, renderPortal } from '@/lib/portal/render';

export const dynamic = 'force-dynamic';

/** The client portal (spec 2.7). Middleware already checked the portal session; this checks again. */
export async function GET(request: Request) {
  const session = await getPortalSession();
  if (!session) return NextResponse.redirect(new URL('/p/sign-in', request.url), 303);
  const model = await loadPortalModel(session.clientId);
  if (!model) return html(renderNotice('Portal not available', 'This portal is not available right now. Ask your Pixelizt contact.'), 404);
  return html(
    renderPortal(model, {
      signedInAs: session.email,
      reportHref: (id, download) => `/p/report/${id}${download ? '?download=1' : ''}`,
      signOutAction: '/p/sign-out',
      autoRefresh: true,
    }),
  );
}
