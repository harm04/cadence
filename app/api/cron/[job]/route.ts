import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { runJob } from '@/lib/jobs/run';
import { JOB_KEYS, type JobKey } from '@/lib/ops/schedule';

/**
 * Scheduled jobs (spec 8), called by pg_cron (supabase/cron.sql) or Vercel Cron
 * with "Authorization: Bearer CRON_SECRET". The IST date guards live in
 * lib/ops/schedule.ts. Add ?force=1 to run a guarded job on another day.
 */
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function isJob(value: string): value is JobKey {
  return (JOB_KEYS as readonly string[]).includes(value);
}

function authorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET ?? '';
  const header = request.headers.get('authorization') ?? '';
  const expected = `Bearer ${secret}`;
  if (secret.length < 16 || header.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(header), Buffer.from(expected));
}

async function handle(request: NextRequest, { params }: { params: Promise<{ job: string }> }) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { job } = await params;
  if (!isJob(job)) return NextResponse.json({ error: 'Unknown job' }, { status: 404 });
  const force = request.nextUrl.searchParams.get('force') === '1';
  const result = await runJob(job, new Date(), { force });
  return NextResponse.json({ job, ...result }, { status: result.ok ? 200 : 500 });
}

export const GET = handle;
export const POST = handle;
