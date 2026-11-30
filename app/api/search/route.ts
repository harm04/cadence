import { NextResponse } from 'next/server';
import { searchAction } from '@/lib/actions/search';

export const dynamic = 'force-dynamic';

/**
 * Global search as a GET route (QA item 14): the box can cancel an older
 * request when you keep typing, and searches never wait behind saves the way
 * Server Actions do. Same checks and results as searchAction.
 */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get('q') ?? '';
  const res = await searchAction(q);
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: /sign in/i.test(res.error) ? 401 : 500 });
  return NextResponse.json(res.data, { headers: { 'Cache-Control': 'private, no-store' } });
}
