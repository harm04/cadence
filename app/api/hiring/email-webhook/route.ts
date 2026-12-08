import { NextResponse } from 'next/server';
import { hdb } from '@/lib/hiring/db';
import { BOUNCE_TAG } from '@/lib/hiring/recipients';
import { verifySvix } from '@/lib/hiring/webhook';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

const MAP: Record<string, 'Delivered' | 'Bounced' | 'Complained'> = {
  'email.delivered': 'Delivered',
  'email.bounced': 'Bounced',
  'email.complained': 'Complained',
};

/** Resend webhook: delivery status for hiring emails. Bounced or spam-marked candidates are tagged and skipped in later sends. */
export async function POST(req: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET ?? '';
  if (!secret) return NextResponse.json({ error: 'Webhook is not configured.' }, { status: 503 });
  const body = await req.text();
  const ok = verifySvix(body, { id: req.headers.get('svix-id'), timestamp: req.headers.get('svix-timestamp'), signature: req.headers.get('svix-signature') }, secret);
  if (!ok) return NextResponse.json({ error: 'Bad signature.' }, { status: 400 });
  let evt: { type?: string; data?: { email_id?: string } };
  try {
    evt = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: 'Bad body.' }, { status: 400 });
  }
  const status = evt.type ? MAP[evt.type] : undefined;
  const id = evt.data?.email_id;
  if (!status || !id) return NextResponse.json({ ok: true, ignored: true });
  const adb = hdb(createAdminClient());
  const { data: row } = await adb.from('email_sends').update({ status }).eq('provider_id', id).select('application_id').maybeSingle();
  if (!row) return NextResponse.json({ ok: true, ignored: true });
  if (status !== 'Delivered' && row.application_id) {
    const { data: app } = await adb.from('applications').select('candidate_id').eq('id', row.application_id).maybeSingle();
    if (app?.candidate_id) {
      const { data: c } = await adb.from('candidates').select('tags').eq('id', app.candidate_id).maybeSingle();
      const tags = (c?.tags as string[] | undefined) ?? [];
      if (!tags.includes(BOUNCE_TAG)) await adb.from('candidates').update({ tags: [...tags, BOUNCE_TAG] }).eq('id', app.candidate_id);
    }
    await adb.from('application_events').insert({ application_id: row.application_id, kind: status === 'Bounced' ? 'email_bounced' : 'email_complained' });
  }
  return NextResponse.json({ ok: true });
}
