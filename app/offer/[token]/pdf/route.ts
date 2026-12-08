import { NextResponse } from 'next/server';
import { offerPdfForToken } from '@/lib/hiring/offerPublic';

export const dynamic = 'force-dynamic';

/** The candidate's letter, only while the single-use link is live. Expired, answered or withdrawn offers give 404. */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await offerPdfForToken(token);
  if (!r) return new NextResponse('Not found', { status: 404 });
  return new NextResponse(new Uint8Array(r.bytes), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${r.fileName}"`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' },
  });
}
