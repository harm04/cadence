import { NextResponse } from 'next/server';
import { requestIp, verifyPortalCode } from '@/lib/portal/data';
import { sameOrigin } from '@/lib/portal/http';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ ok: false, error: 'Open the sign-in page and try again.' }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { email?: unknown; code?: unknown } | null;
  const result = await verifyPortalCode(
    typeof body?.email === 'string' ? body.email : '',
    typeof body?.code === 'string' ? body.code : '',
    requestIp(request.headers),
  );
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
