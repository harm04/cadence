import { describe, expect, it } from 'vitest';
import { describeActivity, httpLabel, linkIsOk, type ActivityItem } from '@/lib/tracker/detail';
import {
  DEFAULT_FILTERS,
  buildColumns,
  buildGrid,
  cellWindow,
  clientProgress,
  isDimmed,
  isOverdue,
  monthBadge,
  statusCounts,
  statusFromCode,
  statusToCode,
  visibleClients,
  weeklyTableLabel,
  type RawGrid,
} from '@/lib/tracker/model';
import { isPrivateAddress } from '@/lib/tracker/linkCheck';
import { weeklyTabLabel, weeklyTabSlug } from '@/components/shell/types';
import { loadSeed, weeklyTabFor } from '../scripts/seed-schema';

const raw: RawGrid = {
  today: '2026-11-29',
  tasks: [
    {
      id: 't1',
      code: 'TASK-001',
      phaseSeq: 1,
      phaseCode: 'P1',
      phaseName: 'Onboarding & Foundation',
      title: 'A',
      owner: 'Admin',
      when: 'By Day 1',
      start: 0,
      end: 0,
      owners: ['harsh'],
    },
    {
      id: 't2',
      code: 'TASK-002',
      phaseSeq: 1,
      phaseCode: 'P1',
      phaseName: 'Onboarding & Foundation',
      title: 'B',
      owner: 'Member 4 / Member 5',
      when: 'Days 1-5',
      start: 0,
      end: 4,
      owners: ['ameen', 'jiya'],
    },
    {
      id: 't3',
      code: 'TASK-003',
      phaseSeq: 2,
      phaseCode: 'P2',
      phaseName: 'M2 Launch & optimization',
      title: 'C',
      owner: 'Member 1',
      when: 'Days 31-40',
      start: 30,
      end: 39,
      owners: ['rizwan'],
    },
  ],
  clients: [
    { id: 'c1', code: 'PXL-002', name: 'Old', onboarding: '2026-09-01', s: 'UDN', p: '010', v: '110' },
    { id: 'c2', code: 'PXL-001', name: 'New', onboarding: '2026-11-25', s: '..U', p: '000', v: '000' },
  ],
};

describe('tracker grid model', () => {
  const grid = buildGrid(raw);

  it('decodes status, proof and visibility strings per task', () => {
    expect(grid.clients[0]?.statuses).toEqual(['Due', 'Done', 'NA']);
    expect(grid.clients[0]?.proof).toEqual([false, true, false]);
    expect(grid.clients[0]?.visible).toEqual([true, true, false]);
    expect(grid.clients[1]?.statuses).toEqual([null, null, 'Due']);
    for (const s of ['Done', 'Due', 'NA', null] as const) expect(statusFromCode(statusToCode(s))).toBe(s);
  });

  it('groups tasks into phases with labels as in v1.01', () => {
    expect(grid.phases.map((p) => p.label)).toEqual(['P1 · Onboarding & Foundation', 'P2 · M2 Launch & optimization']);
    expect(grid.phases[1]?.short).toBe('P2 M2');
    expect(grid.phases[0]?.taskIndexes).toEqual([0, 1]);
  });

  it('computes date windows from onboarding date plus offsets', () => {
    expect(cellWindow({ onboarding: '2026-11-16' }, { start: 30, end: 39 })).toEqual({ start: '2026-12-16', end: '2026-12-25' });
  });

  it('marks Due cells overdue only after 7 days past the end', () => {
    expect(isOverdue('Due', '2026-11-22', '2026-11-29')).toBe(false);
    expect(isOverdue('Due', '2026-11-21', '2026-11-29')).toBe(true);
    expect(isOverdue('Done', '2026-01-01', '2026-11-29')).toBe(false);
  });

  it('shows month-check badges for months 3, 6, 9, 12 and 14 days before', () => {
    expect(monthBadge('2026-09-01', '2026-11-29')).toEqual({ kind: 'month', month: 3, label: '3rd mo' });
    expect(monthBadge('2026-11-25', '2026-11-29')).toBeNull();
    // Month 2 ends on day 60; 14 days or less before that the soon badge shows.
    expect(monthBadge('2026-10-05', '2026-11-29')).toEqual({ kind: 'soon', label: 'check ≤14d' });
    expect(monthBadge('2026-10-25', '2026-11-29')).toBeNull();
  });

  it('counts statuses inside the 14 day window and overdue over all dates', () => {
    const counts = statusCounts(grid, grid.clients, DEFAULT_FILTERS);
    // c1 (day 89): all three started. c2 (day 4): TASK-003 starts on day 30, outside 14 days.
    expect(counts).toEqual({ Done: 1, Due: 1, NA: 1, Empty: 2, Overdue: 1 });
    expect(statusCounts(grid, grid.clients, { ...DEFAULT_FILTERS, window: 'any' }).Due).toBe(2);
  });

  it('dims cells that do not match the status or owner filter', () => {
    const c1 = grid.clients[0]!;
    expect(isDimmed(grid, c1, 1, { ...DEFAULT_FILTERS, status: 'Done' })).toBe(false);
    expect(isDimmed(grid, c1, 0, { ...DEFAULT_FILTERS, status: 'Done' })).toBe(true);
    expect(isDimmed(grid, c1, 0, { ...DEFAULT_FILTERS, status: 'Overdue' })).toBe(false);
    expect(isDimmed(grid, c1, 1, { ...DEFAULT_FILTERS, ownerId: 'jiya' })).toBe(false);
    expect(isDimmed(grid, c1, 0, { ...DEFAULT_FILTERS, ownerId: 'jiya' })).toBe(true);
  });

  it('filters rows by client and month checks', () => {
    expect(visibleClients(grid, { ...DEFAULT_FILTERS, clientId: 'c2' }).map((c) => c.id)).toEqual(['c2']);
    expect(visibleClients(grid, { ...DEFAULT_FILTERS, monthChecks: true }).map((c) => c.id)).toEqual(['c1']);
  });

  it('collapses phases into one 40px column and applies the phase filter', () => {
    const cols = buildColumns(grid, new Set([2]), null);
    expect(cols.map((c) => c.width)).toEqual([120, 120, 40]);
    expect(buildColumns(grid, new Set(), 2)).toEqual([{ kind: 'task', taskIndex: 2, phaseSeq: 2, width: 120 }]);
  });

  it('measures progress over tasks already started', () => {
    expect(clientProgress(grid.clients[0]!, grid.tasks, grid.today)).toBeCloseTo(1 / 3);
    expect(clientProgress(grid.clients[1]!, grid.tasks, grid.today)).toBe(0);
  });

  it('names the weekly table a cell lands in (week 4 runs to month end)', () => {
    expect(weeklyTableLabel('Member 4 / Member 5', '2026-12-03')).toBe('Member 4 / Member 5 · Dec 2026 · Week 1');
    expect(weeklyTableLabel('Member 1', '2026-11-30')).toBe('Member 1 · Nov 2026 · Week 4');
  });
});

describe('task drawer helpers', () => {
  const base: ActivityItem = {
    id: 1,
    actor: 'Admin',
    actorColor: null,
    entityType: 'tracker_entries',
    action: 'x',
    before: null,
    after: null,
    message: null,
    createdAt: '2026-11-29T10:00:00Z',
  };

  it('describes audit lines and comments', () => {
    expect(describeActivity({ ...base, action: 'status_changed', after: { status: 'Done' } })).toEqual({
      text: 'set status to',
      value: 'Done',
    });
    expect(describeActivity({ ...base, action: 'status_changed', after: { status: null } })).toEqual({ text: 'cleared the status' });
    expect(
      describeActivity({ ...base, action: 'admin_approval_changed', after: { admin_approval: 'Approved', status: 'Done' } }).tail,
    ).toBe(' · Tracker marked Done');
    expect(describeActivity({ ...base, action: 'client_visible_changed', after: { client_visible: true } }).text).toBe(
      'made this visible on the client portal',
    );
    expect(describeActivity({ ...base, action: 'comment', message: 'Looks good' })).toEqual({ text: 'commented:', value: 'Looks good' });
    expect(describeActivity({ ...base, entityType: 'evidence_links', action: 'created', after: { url: 'https://a.example' } }).value).toBe(
      'https://a.example',
    );
  });

  it('labels HTTP results', () => {
    expect(httpLabel(200)).toBe('200');
    expect(httpLabel(null)).toBe('Checking');
    expect(httpLabel(0)).toBe('Not verified');
    expect(httpLabel(403)).toBe('Not verified');
    expect(httpLabel(404)).toBe('Broken (404)');
    expect(linkIsOk(403)).toBe(false);
    expect(linkIsOk(204)).toBe(true);
    expect(linkIsOk(404)).toBe(false);
  });

  it('refuses private addresses when checking links', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '::1',
      'fd00::1',
      '::ffff:127.0.0.1',
      '0.0.0.0',
    ]) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
    for (const ip of ['8.8.8.8', '104.16.0.1', '2606:4700::1111']) expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe('shared weekly tab', () => {
  const seed = loadSeed('supabase/seed-data/cadence_seed_sanitized.json');

  it('puts Member 2 and Member 3 on one shared tab and everyone else on their own', () => {
    expect(weeklyTabFor(seed, 'Member 2')).toBe('Member 2 / Member 3');
    expect(weeklyTabFor(seed, 'Member 3')).toBe('Member 2 / Member 3');
    expect(weeklyTabFor(seed, 'Member 5')).toBeNull();
    expect(seed.weekly_table_tabs).toHaveLength(7);
  });

  it('builds the tab slug from the shared label', () => {
    expect(weeklyTabSlug(weeklyTabLabel({ short_name: 'Member 3', weekly_tab: 'Member 2 / Member 3' }))).toBe('member-2-member-3');
    expect(weeklyTabSlug(weeklyTabLabel({ short_name: 'Member 5', weekly_tab: null }))).toBe('member-5');
  });

  it('uses plain hyphens in every When label', () => {
    expect(seed.tasks_master.some((t) => t.when_rule === 'Days 31-35' || /Days \d+-\d+/.test(t.when_rule))).toBe(true);
    expect(seed.tasks_master.every((t) => !t.when_rule.includes(String.fromCharCode(0x2013)))).toBe(true);
  });
});
