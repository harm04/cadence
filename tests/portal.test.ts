import { describe, expect, it } from 'vitest';
import { buildPortalModel, firstBullet, mondayOf, platformOf, serviceOf, type PortalSnapshot } from '@/lib/portal/model';
import { decideSend, decideVerify, sessionExpired, wrongCodeMessage, type Attempt } from '@/lib/portal/limits';
import { esc, renderGate, renderPortal } from '@/lib/portal/render';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const entry = (n: number, over: Partial<PortalSnapshot['entries'][number]>): PortalSnapshot['entries'][number] => ({
  id: uuid(n),
  status: 'Done',
  start: '2026-11-20',
  due: '2026-11-25',
  task: `Task ${n}`,
  phase: 'Off-page',
  updated: '2026-11-25T10:00:00Z',
  links: [],
  ...over,
});

const snap: PortalSnapshot = {
  client: {
    id: uuid(99),
    code: 'PXL-024',
    name: 'Demo Client 24 <b>',
    type: 'Restaurant',
    onboarding: '2026-10-01',
    portalEmail: 'owner@barcode.test',
  },
  entries: [
    entry(1, { task: 'Image Submission', links: [{ url: 'https://www.pinterest.com/pin/1', code: 200, added: '2026-11-25T11:00:00Z' }] }),
    entry(2, { task: 'GBP Posts', due: '2026-11-24' }),
    entry(3, { task: 'Article Submission', due: '2026-10-20' }),
    entry(4, { status: 'Due', task: 'Listing Submission', start: '2026-11-27', due: '2026-12-02' }),
    entry(5, { status: null, task: 'Bookmark Submission', start: '2026-12-03', due: '2026-12-08' }),
  ],
  reports: [
    {
      id: uuid(10),
      type: 'Monthly SEO report',
      month: 'October 2026',
      monthDate: '2026-10-01',
      status: 'Ready',
      fileName: 'oct.pdf',
      uploaded: '2026-11-08T05:00:00Z',
      hasFile: true,
      hasLink: false,
    },
  ],
  messages: [
    { id: uuid(11), weekStart: '2026-11-16', body: 'Hi team,\n\n• Image Submission completed\n\nThanks', sent: '2026-11-22T12:00:00Z' },
  ],
};

describe('portal model', () => {
  const m = buildPortalModel(snap, '2026-11-29', new Date('2026-11-29T12:30:00Z'));

  it('groups services like the prototype', () => {
    expect(serviceOf('GBP Posts', 'x')).toBe('Google Business Profile');
    expect(serviceOf('Image Submission', '')).toBe('Image posts');
    expect(serviceOf('Website Speed', '')).toBe('Website');
    expect(serviceOf('Something', '')).toBe('Off-page SEO');
  });

  it('counts this month only and never invents numbers', () => {
    const k = Object.fromEntries(m.kpis.map((x) => [x.label, x.value]));
    expect(k).toEqual({ 'Live links': 1, 'GBP updates': 1, Articles: 0, 'Image posts': 1, Bookmarks: 0, Listings: 0 });
    expect(m.monthTitle).toBe('November 2026');
  });

  it('counts each proof link on a Done entry, and still counts 1 when there are none', () => {
    const proof = (i: number) => ({ url: `https://www.pinterest.com/pin/${i}`, code: 200, added: '2026-11-25T11:00:00Z' });
    const counted = buildPortalModel(
      {
        ...snap,
        entries: [
          entry(30, { task: 'Image Submission', due: '2026-11-25', links: [proof(1), proof(2), proof(3)] }),
          entry(31, { task: 'GBP Posts', due: '2026-11-26' }),
        ],
      },
      '2026-11-29',
    );
    const k = Object.fromEntries(counted.kpis.map((x) => [x.label, x.value]));
    expect(k['Image posts']).toBe(3);
    expect(k['GBP updates']).toBe(1);
    expect(k['Live links']).toBe(3);
  });

  it('builds the week, work log, live links and coming up', () => {
    expect(m.week.label).toBe('23 - 29 Nov 2026');
    expect(m.week.rows.map((r) => r.task)).toEqual(['Image Submission', 'GBP Posts']);
    expect(m.workLog).toHaveLength(3);
    expect(m.liveLinks[0]?.platform).toBe('pinterest.com');
    expect(m.workingNow.map((w) => w.task)).toEqual(['Listing Submission']);
    expect(m.comingUp.map((u) => [u.when, u.status])).toEqual([
      ['This week', 'In progress'],
      ['Week of 30 Nov', 'Planned'],
    ]);
  });

  it('lists reports and sent weekly messages newest first', () => {
    expect(m.reports.map((r) => r.title)).toEqual(['Weekly update · 16 - 22 Nov', 'Monthly SEO report · October 2026']);
    expect(m.reports[0]?.sub).toBe('Image Submission completed');
    expect(m.reportMonths).toEqual(['November 2026', 'October 2026']);
    expect(m.lastUpdated).toBe('25 Nov 2026, 4:30 PM');
  });

  it('falls back to recent work when nothing finished this week', () => {
    const quiet = buildPortalModel({ ...snap, entries: [entry(3, { due: '2026-10-20' })] }, '2026-11-29');
    expect(quiet.week.isFallback).toBe(true);
    expect(quiet.week.rows).toHaveLength(1);
  });

  it('helpers', () => {
    expect(mondayOf('2026-11-29')).toBe('2026-11-23');
    expect(mondayOf('2026-11-23')).toBe('2026-11-23');
    expect(platformOf('https://docs.google.com/x')).toBe('docs.google.com');
    expect(firstBullet('no bullets')).toBeNull();
  });

  it('renders escaped HTML with the v3 structure', () => {
    const page = renderPortal(m, {
      signedInAs: 'owner@barcode.test',
      reportHref: (id) => `/p/report/${id}`,
      signOutAction: '/p/sign-out',
      autoRefresh: true,
    });
    expect(page).toContain('Demo Client 24 &lt;b&gt;</span> - Your work tracker');
    expect(page).not.toContain('Demo Client 24 <b>');
    for (const t of [
      'Overview',
      'Work Log',
      'Live Links',
      'Coming Up',
      'Reports',
      'PIXELIZT',
      'CLIENT VIEW',
      'LIVE',
      'Sign out',
      'brand-mark',
    ])
      expect(page).toContain(t);
    expect(page).toContain('rel="icon" href="/icon.svg"');
    expect(page).toContain('href="/p/report/' + uuid(10) + '"');
    expect(page).not.toMatch(/gradient\(.*#5B2EFF/i);
    expect(esc('"a"&<')).toBe('&quot;a&quot;&amp;&lt;');
  });

  it('renders the sign-in gate, and a preview gate that posts nothing', () => {
    const gate = renderGate({ preview: null });
    expect(gate).toContain('/p/sign-in/code');
    expect(gate).toContain('brand-mark');
    expect(gate).toContain('rel="icon" href="/icon.svg"');
    const pv = renderGate({ preview: { email: 'ow***@b.in' }, name: 'Demo Client 24' });
    expect(pv).toContain('We sent a 6-digit code to ow***@b.in');
    expect(pv).not.toContain('/p/sign-in/code');
  });
});

describe('portal sign-in limits', () => {
  const now = new Date('2026-11-29T10:00:00Z');
  const at = (min: number, kind: Attempt['kind'] = 'send'): Attempt => ({
    kind,
    created_at: new Date(now.getTime() - min * 60_000).toISOString(),
  });

  it('allows 3 codes per 15 minutes', () => {
    expect(decideSend([at(1), at(2)], now).ok).toBe(true);
    const r = decideSend([at(1), at(2), at(10)], now);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('You asked for 3 codes in a short time. Try again in 5 minutes.');
    expect(decideSend([at(16), at(17), at(18)], now).ok).toBe(true);
    expect(decideSend([], now, 10).ok).toBe(false);
  });

  it('codes expire after 10 minutes and allow 5 tries', () => {
    expect(decideVerify([at(11)], now).ok).toBe(false);
    expect(decideVerify([], now).ok).toBe(false);
    const ok = decideVerify([at(3), at(2, 'verify_fail')], now);
    expect(ok).toEqual({ ok: true, triesLeft: 4 });
    const fails = [at(5), ...[4, 3, 2, 1, 0].map((n) => at(n, 'verify_fail'))];
    expect(decideVerify(fails, now)).toEqual({ ok: false, error: 'Too many wrong codes. Send a new code.' });
    // A new code resets the count.
    expect(decideVerify([...fails, at(0)], now).ok).toBe(true);
    expect(wrongCodeMessage(5)).toBe('That code is not right. 4 tries left.');
    expect(wrongCodeMessage(2)).toBe('That code is not right. 1 try left.');
    expect(wrongCodeMessage(1)).toBe('That code is not right. Send a new code.');
  });

  it('sessions last 30 days', () => {
    expect(sessionExpired('2026-10-29T09:00:00Z', now)).toBe(true);
    expect(sessionExpired('2026-11-01T09:00:00Z', now)).toBe(false);
    expect(sessionExpired(null, now)).toBe(false);
  });
});

describe('round 9: portal shows finished work and unverified links', () => {
  const s: PortalSnapshot = {
    ...snap,
    entries: [
      entry(20, {
        task: 'Article Submission',
        due: '2026-11-30',
        doneOn: '2026-11-28',
        links: [
          { url: 'https://medium.com/a', code: 403, added: '2026-11-28T11:00:00Z' },
          { url: 'https://example.com/ok', code: 200, added: '2026-11-28T11:01:00Z' },
          { url: 'https://example.com/b', code: null, added: '2026-11-28T11:02:00Z' },
          { url: 'https://example.com/c', code: 200, added: '2026-11-28T11:03:00Z' },
        ],
      }),
    ],
  };
  const m = buildPortalModel(s, '2026-11-29', new Date('2026-11-29T12:30:00Z'));
  it('lists a Done cell due tomorrow, dated by when it was finished', () => {
    expect(m.workLog).toHaveLength(1);
    expect(m.workLog[0]?.dateIso).toBe('2026-11-28');
  });
  it('Live Links keeps the 403 link', () => {
    expect(m.liveLinks.map((l) => l.url)).toContain('https://medium.com/a');
  });
  it('Work Log proof lists up to 3 links and a +N more control', () => {
    const html = renderPortal(m, { signedInAs: 'owner@barcode.test', reportHref: (id) => `/p/report/${id}`, signOutAction: '/p/sign-out', autoRefresh: false });
    expect(html).toContain('medium.com');
    expect(html).toContain('+1 more');
    expect(html).toContain('data-goto="live-links"');
  });
  it('an old Done cell without doneOn falls back to its due date', () => {
    const m2 = buildPortalModel({ ...s, entries: [entry(21, { due: '2026-11-20' })] }, '2026-11-29');
    expect(m2.workLog[0]?.dateIso).toBe('2026-11-20');
  });
});
