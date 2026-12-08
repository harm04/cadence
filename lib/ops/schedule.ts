/**
 * The 6 scheduled jobs (spec 8), their IST times, the date guards the job
 * route applies, and the next run for the Ops page. Pure, so unit tested.
 */

export const JOB_KEYS = ['nightly_sync', 'weekend_carry', 'health_daily', 'weekly_backup', 'monthly_archive', 'portal_refresh', 'hiring_sender_check'] as const;
export type JobKey = (typeof JOB_KEYS)[number];

export const JOBS: Record<JobKey, { label: string; what: string; when: string; cron: string }> = {
  nightly_sync: {
    label: 'Nightly sync',
    what: 'Counts tasks due tomorrow for each weekly table and posts the reminder to Slack',
    when: 'Daily 6:00 PM IST',
    cron: '30 12 * * *',
  },
  weekend_carry: {
    label: 'Week-end carry over',
    what: 'Moves unapproved tasks to the Due list and into the next week',
    when: '8:00 PM IST on the 7th, 14th, 21st and last day',
    cron: '30 14 * * *',
  },
  health_daily: {
    label: 'Proof link health',
    what: 'Checks every proof link and stores its HTTP code, then sends the summary',
    when: 'Daily 7:00 PM IST',
    cron: '30 13 * * *',
  },
  weekly_backup: {
    label: 'Weekly backup',
    what: 'Exports every table to JSON in Storage backups/',
    when: 'Sunday 3:00 AM IST',
    cron: '30 21 * * 6',
  },
  monthly_archive: {
    label: 'Monthly archive',
    what: "Saves a read-only snapshot of last month's weekly tables and messages",
    when: '1st of the month 4:00 AM IST',
    cron: '30 22 28-31 * *',
  },
  portal_refresh: {
    label: 'Portal refresh',
    what: 'Checks that every client portal loads with current data',
    when: 'Every 5 minutes',
    cron: '*/5 * * * *',
  },
  hiring_sender_check: {
    label: 'Hiring mail',
    what: 'Rechecks a pending hiring sender domain, sends queued hiring emails that are due and anonymises candidates past retention',
    when: 'Every 30 minutes',
    cron: '*/30 * * * *',
  },
};

const IST_MS = 330 * 60_000;

/** IST calendar parts of an instant. */
export function istParts(now: Date): { y: number; m: number; d: number; hh: number; mm: number; dow: number } {
  const t = new Date(now.getTime() + IST_MS);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate(), hh: t.getUTCHours(), mm: t.getUTCMinutes(), dow: t.getUTCDay() };
}

function lastDay(y: number, m: number): number {
  return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
}

function istInstant(y: number, m: number, d: number, hh: number, mm: number): Date {
  return new Date(Date.UTC(y, m, d, hh, mm) - IST_MS);
}

/** Whether the job should do its work today (IST). pg_cron fires daily; the route applies these guards. */
export function shouldRun(job: JobKey, now: Date): boolean {
  const p = istParts(now);
  if (job === 'weekend_carry') return [7, 14, 21, lastDay(p.y, p.m)].includes(p.d);
  if (job === 'monthly_archive') return p.d === 1;
  return true;
}

/** Next scheduled run after `now`. */
export function nextRun(job: JobKey, now: Date): Date {
  if (job === 'portal_refresh' || job === 'hiring_sender_check') {
    const step = job === 'portal_refresh' ? 5 : 30;
    const next = new Date(now.getTime());
    next.setUTCSeconds(0, 0);
    next.setUTCMinutes(next.getUTCMinutes() - (next.getUTCMinutes() % step) + step);
    return next;
  }
  const at: Record<Exclude<JobKey, 'portal_refresh' | 'hiring_sender_check'>, [number, number]> = {
    nightly_sync: [18, 0],
    weekend_carry: [20, 0],
    health_daily: [19, 0],
    weekly_backup: [3, 0],
    monthly_archive: [4, 0],
  };
  const [hh, mm] = at[job];
  const p = istParts(now);
  for (let i = 0; i < 40; i++) {
    const day = new Date(Date.UTC(p.y, p.m, p.d + i));
    const y = day.getUTCFullYear();
    const m = day.getUTCMonth();
    const d = day.getUTCDate();
    const ok =
      job === 'weekend_carry'
        ? [7, 14, 21, lastDay(y, m)].includes(d)
        : job === 'weekly_backup'
          ? day.getUTCDay() === 0
          : job === 'monthly_archive'
            ? d === 1
            : true;
    if (!ok) continue;
    const t = istInstant(y, m, d, hh, mm);
    if (t.getTime() > now.getTime()) return t;
  }
  return istInstant(p.y, p.m, p.d + 1, hh, mm);
}

/** One readable line from a job_runs summary for the Ops page: an error, a skip reason, or up to 3 numbers and words. */
export function summaryLine(summary: unknown): string {
  if (!summary || typeof summary !== 'object' || Array.isArray(summary)) return '';
  const o = summary as Record<string, unknown>;
  if (typeof o.error === 'string') return o.error;
  if (o.skipped === true) return typeof o.reason === 'string' ? o.reason : 'Skipped';
  return Object.entries(o)
    .filter(([, v]) => typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean')
    .slice(0, 3)
    .map(
      ([k, v]) =>
        `${k
          .replace(/([a-z])([A-Z])/g, '$1 $2')
          .replace(/_/g, ' ')
          .toLowerCase()}: ${String(v)}`,
    )
    .join(' | ');
}

/** Status word for the latest run of a job. */
export function runStatus(run: { finished_at: string | null; ok: boolean | null } | null): 'OK' | 'Failed' | 'Running' | 'Not run yet' {
  if (!run) return 'Not run yet';
  if (!run.finished_at) return 'Running';
  return run.ok ? 'OK' : 'Failed';
}
