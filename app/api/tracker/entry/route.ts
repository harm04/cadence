import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { entryDetailSchema } from '@/lib/tracker/schema';

export const dynamic = 'force-dynamic';

const query = z.object({ client: z.string().uuid(), task: z.string().uuid() });

/**
 * Task drawer data for one Tracker cell (QA round 1, item 4). A GET route, so
 * the drawer can load and prefetch on hover in parallel with saves (Server
 * Actions run one at a time). Uses the caller's session: entry_detail checks
 * that they are active staff and RLS applies to every row it reads.
 */
export async function GET(request: Request) {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const parsed = query.safeParse(params);
  if (!parsed.success) return NextResponse.json({ error: 'That Tracker cell does not exist.' }, { status: 400 });
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims?.sub) return NextResponse.json({ error: 'Session expired, sign in again.' }, { status: 401 });
  const { data, error } = await supabase.rpc('entry_detail', { p_client_id: parsed.data.client, p_task_id: parsed.data.task });
  if (error) {
    const denied = error.code === '42501';
    if (!denied) console.error(error);
    return NextResponse.json(
      { error: denied ? 'You do not have access to this task.' : 'Could not load this task. Try again.' },
      { status: denied ? 403 : 500 },
    );
  }
  if (!data) return NextResponse.json({ error: 'That Tracker cell no longer exists.' }, { status: 404 });
  const detail = entryDetailSchema.safeParse(data);
  if (!detail.success) {
    console.error(detail.error);
    return NextResponse.json({ error: 'Could not read this task. Please reload the page.' }, { status: 500 });
  }
  return NextResponse.json(detail.data, { headers: { 'Cache-Control': 'private, no-store' } });
}
