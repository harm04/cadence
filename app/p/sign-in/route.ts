import { NextResponse } from 'next/server';
import { getPortalSession } from '@/lib/portal/data';
import { html } from '@/lib/portal/http';
import { prefillEmail } from '@/lib/portal/link';
import { renderGate } from '@/lib/portal/render';

export const dynamic = 'force-dynamic';

/** Client portal sign-in: email, then a 6-digit code (spec 6). */
export async function GET(request: Request) {
  const url = new URL(request.url);
  if (await getPortalSession()) return NextResponse.redirect(new URL('/p', request.url), 303);
  const error = url.searchParams.get('expired') ? 'Your 30 days on this device are up. Sign in again to keep viewing your portal.' : null;
  return html(renderGate({ preview: null, error, email: prefillEmail(url.searchParams.get('email')) }));
}
