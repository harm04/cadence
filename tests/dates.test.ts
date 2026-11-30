import { describe, expect, it } from 'vitest';
import { addBusinessDays, clientMonth, daysBetween, formatDay, formatTimeIst, formatWindow, todayIst } from '@/lib/domain/dates';

describe('IST dates', () => {
  it('uses the Asia/Kolkata calendar day', () => {
    // 20:00 UTC on 28 Nov is 01:30 IST on 29 Nov.
    expect(todayIst(new Date('2026-11-28T20:00:00Z'))).toBe('2026-11-29');
    expect(todayIst(new Date('2026-11-28T18:00:00Z'))).toBe('2026-11-28');
  });
  it('formats days, windows and times', () => {
    expect(formatDay('2026-11-16')).toBe('16 Nov 2026');
    expect(formatWindow('2026-11-16', '2026-12-01')).toBe('16 Nov - 1 Dec');
    expect(formatWindow('2026-11-16', '2026-11-16')).toBe('16 Nov');
    expect(formatTimeIst('2026-11-29T10:15:00Z')).toBe('3:45 PM IST');
  });
  it('adds days and counts months like the Tracker', () => {
    expect(addBusinessDays('2026-11-16', 15)).toBe('2026-12-01');
    expect(daysBetween('2026-11-16', '2026-11-29')).toBe(13);
    expect(clientMonth('2026-11-16', '2026-11-29')).toBe(1);
    expect(clientMonth('2026-09-11', '2026-11-29')).toBe(3);
  });
});

describe('formatDay with timestamps', () => {
  it('shows an ISO timestamp as its IST day', async () => {
    const { formatDay } = await import('@/lib/domain/dates');
    expect(formatDay('2026-11-29T20:00:00+00:00')).toBe('30 Nov 2026');
    expect(formatDay('2026-11-29')).toBe('29 Nov 2026');
  });
});
