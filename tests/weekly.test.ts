import { describe, expect, it } from 'vitest';
import {
  carriedLabel,
  currentWeek,
  daysLate,
  dueList,
  groupByWeek,
  monthLabel,
  monthOptions,
  nextWeekBlock,
  weekBlock,
  weekOfMonth,
  weekRanges,
  type WeeklyEntryRow,
  type WeeklyOwnRow,
} from '@/lib/weekly/model';

function entry(p: Partial<WeeklyEntryRow>): WeeklyEntryRow {
  return {
    kind: 'entry',
    id: 'e',
    clientId: 'c',
    clientCode: 'PXL-001',
    clientName: 'A',
    taskId: 't',
    taskCode: 'TASK-001',
    title: 'T',
    owner: 'Member 5',
    ownerIds: ['j'],
    due: '2026-11-10',
    originalDue: '2026-11-10',
    carried: 0,
    status: null,
    lead: null,
    admin: null,
    skipsLead: false,
    links: [],
    ...p,
  };
}

const own: WeeklyOwnRow = {
  kind: 'own',
  id: 'o',
  ownerId: 'j',
  ownerShort: 'Member 5',
  clientId: null,
  clientCode: null,
  clientName: null,
  title: 'Own',
  due: '2026-11-29',
  lead: null,
  admin: null,
  ownerIsAdmin: false,
  links: [],
};

describe('weekly model', () => {
  it('splits a month into weeks 1-7, 8-14, 15-21 and 22 to month end', () => {
    expect([1, 7, 8, 14, 15, 21, 22, 30].map((d) => weekOfMonth(`2026-11-${String(d).padStart(2, '0')}`))).toEqual([
      1, 1, 2, 2, 3, 3, 4, 4,
    ]);
    expect(weekRanges('2026-11-01').map((w) => w.label)).toEqual(['1-7 Nov 2026', '8-14 Nov 2026', '15-21 Nov 2026', '22-30 Nov 2026']);
    expect(weekRanges('2027-02-01')[3]?.label).toBe('22-28 Feb 2027');
  });

  it('names months and offers 3 back and 2 ahead', () => {
    expect(monthLabel('2026-11-29')).toBe('November 2026');
    expect(monthOptions('2026-11-29')).toEqual(['2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01', '2027-01-01']);
  });

  it('tags this week only in the current month', () => {
    expect(currentWeek('2026-11-29', '2026-11-01')).toBe(4);
    expect(currentWeek('2026-11-29', '2026-10-01')).toBeNull();
  });

  it('groups rows by week, sorted by deadline', () => {
    const g = groupByWeek([entry({ id: 'b', due: '2026-11-12' }), entry({ id: 'a', due: '2026-11-09' }), own]);
    expect(g[2].map((r) => r.id)).toEqual(['a', 'b']);
    expect(g[4].map((r) => r.id)).toEqual(['o']);
  });

  it('counts days late until Admin approves or the cell is Done', () => {
    expect(daysLate(entry({}), '2026-11-15')).toBe(5);
    expect(daysLate(entry({ admin: 'Approved' }), '2026-11-15')).toBe(0);
    expect(daysLate(entry({ status: 'Done' }), '2026-11-15')).toBe(0);
    expect(daysLate(entry({}), '2026-11-10')).toBe(0);
    expect(dueList([entry({}), own], '2026-11-15').map((r) => r.id)).toEqual(['e']);
  });

  it('labels carried cells by the week they came from', () => {
    expect(carriedLabel(entry({ carried: 1, originalDue: '2026-11-03', due: '2026-11-10' }))).toBe('Carried from Week 1');
    expect(carriedLabel(entry({ carried: 1, originalDue: '2026-10-28', due: '2026-11-04' }))).toBe('Carried from Oct');
    expect(carriedLabel(entry({}))).toBeNull();
  });

  it('builds Weekly links blocks with a hyphen, never an en dash', () => {
    expect(weekBlock('2026-11-29')).toEqual({ label: 'Week 4 · 22-30 Nov 2026', start: '2026-11-22', end: '2026-11-30' });
    expect(nextWeekBlock('2026-11-29', []).label).toBe('Week 4 · 22-30 Nov 2026');
    expect(nextWeekBlock('2026-11-29', [{ label: 'Week 4 · 22-30 Nov 2026', end: '2026-11-30' }]).label).toBe('Week 1 · 1-7 Dec 2026');
  });
});
