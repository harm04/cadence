import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * Uptime check (QA round 1, security and ops). GET /api/health answers 200
 * with {"ok":true}. Add ?deep=1 to also check that Supabase answers; that
 * returns 503 when it does not. Never returns secrets or data.
 */
export async function GET(request: Request) {
  const started = Date.now();
  const deep = new URL(request.url).searchParams.get('deep') === '1';
  const body: { ok: boolean; time: string; supabase?: 'ok' | 'down' | 'not configured'; ms?: number } = {
    ok: true,
    time: new Date().toISOString(),
  };
  if (deep) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) {
      body.ok = false;
      body.supabase = 'not configured';
    } else {
      try {
        const res = await fetch(`${url}/auth/v1/health`, { headers: { apikey: key }, cache: 'no-store', signal: AbortSignal.timeout(4000) });
        body.supabase = res.ok ? 'ok' : 'down';
        body.ok = res.ok;
      } catch {
        body.ok = false;
        body.supabase = 'down';
      }
    }
    body.ms = Date.now() - started;
  }
  return NextResponse.json(body, { status: body.ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}
