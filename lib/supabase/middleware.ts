import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import type { User } from '@supabase/supabase-js';
import { getPublicEnv } from '@/lib/env';
import type { Database } from './types';

export interface SessionResult {
  response: NextResponse;
  user: User | null;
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
  if (!env) return { response, user: null, supabase: null };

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

  // getUser() validates the token with Supabase Auth; never trust getSession() alone on the server.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return { response, user, supabase };
}

/** Builds a redirect or rewrite that keeps any refreshed auth cookies. */
export function withSessionCookies(from: NextResponse, to: NextResponse): NextResponse {
  for (const cookie of from.cookies.getAll()) to.cookies.set(cookie);
  return to;
}
