import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { getPublicEnv } from '@/lib/env';
import type { Database } from './types';

/** The few user fields the middleware needs, read from the verified access token. */
export interface SessionUser {
  id: string;
  last_sign_in_at: string | null;
}

export interface SessionResult {
  response: NextResponse;
  user: SessionUser | null;
  /** True when the browser sent a session that could not be refreshed (it expired or was revoked). */
  expired: boolean;
  supabase: ReturnType<typeof createServerClient<Database>> | null;
}

/**
 * Refreshes the Supabase session cookie and returns the signed-in user.
 * The returned response must be passed on (or its cookies copied) so the
 * refreshed session reaches the browser.
 */
export async function updateSession(request: NextRequest): Promise<SessionResult> {
  let response = NextResponse.next({ request });
  const env = getPublicEnv();
  if (!env) return { response, user: null, supabase: null, expired: false };

  const supabase = createServerClient<Database>(env.supabaseUrl, env.supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
      },
    },
  });

  // getClaims() verifies the access token (locally when the project uses
  // asymmetric signing keys, otherwise with Supabase Auth) and refreshes it
  // when needed. Never trust getSession() alone on the server.
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  const user: SessionUser | null = claims?.sub
    ? { id: claims.sub, last_sign_in_at: lastSignIn(claims as Record<string, unknown>) }
    : null;
  const hadSession = request.cookies.getAll().some((c) => c.name.startsWith('sb-') && c.name.includes('auth-token'));
  return { response, user, supabase, expired: !user && hadSession };
}

/** Builds a redirect or rewrite that keeps any refreshed auth cookies. */
export function withSessionCookies(from: NextResponse, to: NextResponse): NextResponse {
  for (const cookie of from.cookies.getAll()) to.cookies.set(cookie);
  return to;
}

/** Sign-in time from the token: the newest password or OTP authentication, if the token lists them. */
function lastSignIn(claims: Record<string, unknown>): string | null {
  const amr = claims.amr;
  if (Array.isArray(amr)) {
    const times = amr.map((a) => Number((a as { timestamp?: number }).timestamp)).filter((t) => Number.isFinite(t) && t > 0);
    if (times.length) return new Date(Math.max(...times) * 1000).toISOString();
  }
  return null;
}
