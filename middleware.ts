import { prefillEmail } from '@/lib/portal/link';
import { NextResponse, type NextRequest } from 'next/server';
import { updateSession, withSessionCookies } from '@/lib/supabase/middleware';
import { isAdminOnlyPath } from '@/lib/nav';
import { sessionExpired } from '@/lib/portal/limits';
import { LAST_CLIENT_COOKIE } from '@/lib/lastClient';

/**
 * Route protection (spec section 6):
 *  - staff routes (the (app) group) need an active users_profile row
 *  - /p needs a signed-in client portal user
 *  - /today and /manage answer 403 for anyone who is not an Admin
 * Pages and Server Actions check again on the server; this is the first gate.
 */

const PUBLIC_PATHS = ['/sign-in', '/p/sign-in', '/forbidden', '/offer'];

function isPublic(pathname: string): boolean {
  if (PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return true;
  // The design check page holds no data. It is open in development only.
  if (pathname === '/dev/ui' && process.env.NODE_ENV !== 'production') return true;
  return false;
}

function isPortalPath(pathname: string): boolean {
  return pathname === '/p' || pathname.startsWith('/p/');
}

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const { response, user, supabase, expired } = await updateSession(request);
  // Server Actions check the session and permissions themselves; skipping the
  // profile lookup here saves a database round trip on every save.
  const isAction = request.method === 'POST' && request.headers.has('next-action');
  // In-app navigations (RSC requests) render pages that call requireStaff/requireCan
  // themselves, so the profile lookup below only runs on full page loads.
  const isRscNavigation = request.headers.get('rsc') === '1';

  const redirectTo = (path: string) => withSessionCookies(response, NextResponse.redirect(new URL(path, request.url)));

  if (isPublic(pathname)) {
    if (pathname === '/sign-in' && user && supabase) {
      const { data: staff } = await supabase.from('team_public').select('is_active').eq('id', user.id).maybeSingle();
      if (staff?.is_active) return redirectTo('/');
    }
    return response;
  }

  if (isPortalPath(pathname)) {
    // /p?email= is the link admins share: keep the prefill whenever the visitor is sent to sign in,
    // including a signed-in staff session (not a portal user), which then sees the gate with the email filled in.
    const signInUrl = (withExpired: boolean) => {
      const email = pathname === '/p' ? prefillEmail(request.nextUrl.searchParams.get('email')) : '';
      const q = new URLSearchParams();
      if (withExpired) q.set('expired', '1');
      if (email) q.set('email', email);
      return `/p/sign-in${q.size ? `?${q}` : ''}`;
    };
    if (!user || !supabase) return redirectTo(signInUrl(Boolean(expired)));
    const { data: clientId } = await supabase.rpc('portal_client_id');
    if (!clientId) return redirectTo(signInUrl(false));
    // Portal sessions last 30 days on a device (spec 6), then sign in again.
    if (sessionExpired(user.last_sign_in_at, new Date())) {
      const out = NextResponse.redirect(new URL(signInUrl(true), request.url));
      for (const c of request.cookies.getAll()) if (c.name.startsWith('sb-')) out.cookies.delete(c.name);
      return out;
    }
    return response;
  }

  // Everything else is a staff page.
  if (!user || !supabase) {
    if (isAction) return response;
    const next = encodeURIComponent(`${pathname}${search}`);
    // A session that ran out says so, and the page you were on comes back after signing in.
    return redirectTo(`/sign-in?next=${next}${expired ? '&expired=1' : ''}`);
  }
  // Remember the client being opened (QA item 16), so /clients and Upload report
  // start there even if the page is left before it finishes loading.
  const opened = /^\/clients\/([A-Za-z0-9_-]{1,40})$/.exec(pathname)?.[1];
  if (opened && !isAction) {
    response.cookies.set(LAST_CLIENT_COOKIE, opened, { path: '/', maxAge: 60 * 60 * 24 * 30, sameSite: 'lax' });
  }
  if (isAction || isRscNavigation) return response;

  const { data: staff } = await supabase.from('team_public').select('role, is_active').eq('id', user.id).maybeSingle();
  if (!staff || !staff.is_active) {
    const { data: clientId } = await supabase.rpc('portal_client_id');
    return redirectTo(clientId ? '/p' : '/sign-in?error=no-access');
  }

  if (isAdminOnlyPath(pathname) && staff.role !== 'admin') {
    return withSessionCookies(response, NextResponse.rewrite(new URL('/forbidden', request.url), { status: 403 }));
  }

  return response;
}

export const config = {
  matcher: [
    // Skip Next internals, static files and API routes (they authenticate themselves).
    '/((?!_next/static|_next/image|favicon.ico|icon.svg|robots.txt|api/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?)$).*)',
  ],
};
