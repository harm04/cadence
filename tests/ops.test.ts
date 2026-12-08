import { describe, expect, it } from 'vitest';
import { JOB_KEYS, JOBS, istParts, nextRun, runStatus, shouldRun, summaryLine } from '@/lib/ops/schedule';

/** An IST wall-clock time as an instant. */
const ist = (s: string) => new Date(`${s}+05:30`);

describe('scheduled jobs (spec 8)', () => {
  it('has the 7 jobs with UTC crons that land on the IST times', () => {
    expect(JOB_KEYS).toHaveLength(7);
    expect(JOBS.nightly_sync.cron).toBe('30 12 * * *'); // 18:00 IST
    expect(JOBS.health_daily.cron).toBe('30 13 * * *'); // 19:00 IST
    expect(JOBS.weekend_carry.cron).toBe('30 14 * * *'); // 20:00 IST
    expect(JOBS.weekly_backup.cron).toBe('30 21 * * 6'); // Sunday 03:00 IST
    expect(JOBS.portal_refresh.cron).toBe('*/5 * * * *');
  });

  it('reads IST calendar parts across the UTC date line', () => {
    const p = istParts(new Date('2026-11-30T20:00:00Z')); // 1:30 AM IST on 1 Dec
    expect([p.m + 1, p.d, p.hh, p.mm]).toEqual([12, 1, 1, 30]);
  });

  it('runs week-end carry only on the 7th, 14th, 21st and last day (IST)', () => {
    for (const d of ['2026-11-07', '2026-11-14', '2026-11-21', '2026-11-30', '2026-02-28'])
      expect(shouldRun('weekend_carry', ist(`${d}T20:00:00`))).toBe(true);
    for (const d of ['2026-11-08', '2026-11-29', '2026-12-30']) expect(shouldRun('weekend_carry', ist(`${d}T20:00:00`))).toBe(false);
    expect(shouldRun('weekend_carry', ist('2028-02-29T20:00:00'))).toBe(true);
  });

  it('runs the monthly archive only on the 1st (IST)', () => {
    expect(shouldRun('monthly_archive', new Date('2026-11-30T22:30:00Z'))).toBe(true); // 04:00 IST 1 Dec
    expect(shouldRun('monthly_archive', new Date('2026-11-29T22:30:00Z'))).toBe(false);
    expect(shouldRun('nightly_sync', ist('2026-11-29T18:00:00'))).toBe(true);
  });

  it('finds the next run in IST', () => {
    const now = ist('2026-11-29T18:30:00');
    expect(nextRun('nightly_sync', now).toISOString()).toBe(ist('2026-11-30T18:00:00').toISOString());
    expect(nextRun('health_daily', now).toISOString()).toBe(ist('2026-11-29T19:00:00').toISOString());
    expect(nextRun('weekend_carry', now).toISOString()).toBe(ist('2026-11-30T20:00:00').toISOString());
    expect(nextRun('weekly_backup', now).toISOString()).toBe(ist('2026-12-06T03:00:00').toISOString());
    expect(nextRun('monthly_archive', now).toISOString()).toBe(ist('2026-12-01T04:00:00').toISOString());
    expect(nextRun('portal_refresh', ist('2026-11-29T18:32:10')).toISOString()).toBe(ist('2026-11-29T18:35:00').toISOString());
  });

  it('summarises a run in one line', () => {
    expect(summaryLine({ error: 'Slack said 500' })).toBe('Slack said 500');
    expect(summaryLine({ skipped: true, reason: 'Not a run day in IST' })).toBe('Not a run day in IST');
    expect(summaryLine({ checked: 4, ok: 0, broken: 4, slack: 'skipped' })).toBe('checked: 4 | ok: 0 | broken: 4');
    expect(summaryLine({ trackerCells: 3, perMember: [] })).toBe('tracker cells: 3');
    expect(summaryLine(null)).toBe('');
    expect(runStatus(null)).toBe('Not run yet');
    expect(runStatus({ finished_at: null, ok: null })).toBe('Running');
    expect(runStatus({ finished_at: 'x', ok: false })).toBe('Failed');
    expect(runStatus({ finished_at: 'x', ok: true })).toBe('OK');
  });
});
