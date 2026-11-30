import { describe, expect, it } from 'vitest';
import { acceptDraft, runChecks, templateMessage, weekRangeLabel } from '@/lib/domain/weeklyMessage';
import { maskEmail, maskUrl } from '@/lib/domain/mask';
import type { WeeklyFacts } from '@/lib/reports/schema';

const facts: WeeklyFacts = {
  client: { id: 'c', code: 'PXL-024', name: 'Demo Client 24' },
  weekStart: '2026-11-23',
  weekEnd: '2026-11-29',
  done: [
    {
      title: 'Image Submission',
      taskCode: 'TASK-068',
      clientVisible: true,
      lead: 'Approved',
      admin: 'Approved',
      skipsLead: false,
      links: [{ url: 'https://a', http: 200 }],
    },
    {
      title: 'Article Submission',
      taskCode: 'TASK-069',
      clientVisible: true,
      lead: null,
      admin: null,
      skipsLead: false,
      links: [{ url: 'https://b', http: 404 }],
    },
    {
      title: 'Internal check',
      taskCode: 'TASK-001',
      clientVisible: false,
      lead: null,
      admin: null,
      skipsLead: true,
      links: [{ url: 'https://c', http: null }],
    },
  ],
  report: { month: 'November 2026', type: 'Monthly SEO report', status: 'Ready' },
  latestReport: { month: 'November 2026', status: 'Ready', hidden: false },
};

describe('weekly message', () => {
  it('labels the week like "23 - 29 Nov"', () => {
    expect(weekRangeLabel('2026-11-23', '2026-11-29')).toBe('23 - 29 Nov');
    expect(weekRangeLabel('2026-11-30', '2026-12-06')).toBe('30 Nov - 6 Dec');
  });

  it('runs the four checks from the facts only', () => {
    const c = runChecks(facts);
    expect(c.checks.map((x) => x.label)).toEqual(['Tracker', 'Weekly tables', 'Live links', 'Reports']);
    expect(c.checks[0]!.detail).toBe('3 tasks marked Done between 23 and 29 Nov (1 internal, not mentioned)');
    expect(c.checks[1]!.detail).toBe('2 of 3 approved by a lead or Admin');
    expect(c.checks[2]!.detail).toBe('1 proof link loads, 1 return an error and is left out, 1 not checked yet and left out');
    expect(c.tasks).toEqual(['Image Submission', 'Article Submission']);
  });

  it('writes the exact format of spec 3.7', () => {
    expect(templateMessage(facts)).toBe(
      [
        'Hi Demo Client 24 team,',
        '',
        'Here is your update for this week (23 - 29 Nov):',
        '',
        '• Image Submission completed',
        '• Article Submission completed',
        '• Your November report is ready in your portal under Reports',
        '',
        'All proof links are in your portal under Live Links. Reply here if you have any questions.',
        '',
        '- Team Pixelizt',
      ].join('\n'),
    );
  });

  it('leaves out the report line when no visible report exists', () => {
    expect(templateMessage({ ...facts, report: null })).not.toContain('report is ready');
    expect(templateMessage({ ...facts, done: [] })).toContain('• No client-facing tasks were completed this week');
  });

  it('accepts an AI draft only when it keeps the frame and the facts', () => {
    const t = templateMessage(facts);
    expect(acceptDraft(t, facts)).toBe(t);
    expect(acceptDraft(t.replace('• Image Submission completed', '• Image Submission completed on 12 sites'), facts)).toBeNull();
    expect(acceptDraft(t.replace('• Article Submission completed', '• We also redesigned your website'), facts)).toBeNull();
    expect(acceptDraft(`Hello!\n${t}`, facts)).toBeNull();
    expect(acceptDraft(t.replace('- Team Pixelizt', 'Cheers'), facts)).toBeNull();
  });
});

describe('masking for members', () => {
  it('masks portal emails and links', () => {
    expect(maskEmail('owner@barcode.test')).toBe('ow•••@bar•••.test');
    expect(maskEmail(null)).toBe('Not set');
    expect(maskUrl('https://docs.google.com/spreadsheets/d/abc123')).toBe('docs.google.com/spreadsheets/d/••••');
  });
});
