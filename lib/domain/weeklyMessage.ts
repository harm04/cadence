import { linkState } from '@/lib/tracker/linkState';
/**
 * Weekly client message (spec 3.7 and 7). Pure: the four checks and the
 * deterministic template, plus a guard that only accepts an AI draft when it
 * keeps the exact format and mentions nothing beyond the checked facts.
 */
import type { WeeklyFacts } from '@/lib/reports/schema';

/** En dash and em dash, built from code points so the source stays free of them. */
export const LONG_DASH = new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]`);
const LONG_DASHES = new RegExp(LONG_DASH.source, 'g');

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function dm(date: string): { d: number; m: string } {
  const [, m = 1, d = 1] = date.split('-').map(Number);
  return { d, m: SHORT[m - 1]! };
}

/** "23 - 29 Nov", or "28 Nov - 4 Dec" across months. */
export function weekRangeLabel(start: string, end: string): string {
  const a = dm(start);
  const b = dm(end);
  return a.m === b.m ? `${a.d} - ${b.d} ${b.m}` : `${a.d} ${a.m} - ${b.d} ${b.m}`;
}

export interface WeeklyCheck {
  key: 'tracker' | 'weekly' | 'links' | 'reports';
  label: string;
  detail: string;
}

export interface WeeklyChecks {
  checks: WeeklyCheck[];
  /** Client-visible task titles done this week, unique, in order. */
  tasks: string[];
  reportLine: string | null;
  goodLinks: number;
  badLinks: number;
  uncheckedLinks: number;
}

function approved(t: WeeklyFacts['done'][number]): boolean {
  return t.admin === 'Approved' || t.lead === 'Approved' || t.skipsLead;
}

export function runChecks(f: WeeklyFacts): WeeklyChecks {
  const range = weekRangeLabel(f.weekStart, f.weekEnd);
  const [a, b] = range.split(' - ');
  const visible = f.done.filter((t) => t.clientVisible);
  const tasks = [...new Set(visible.map((t) => t.title))];
  const links = f.done.flatMap((t) => t.links);
  // Good = ok or unverified (the site only refused our server). Left out only when really gone.
  const goodLinks = links.filter((l) => linkState(l.http) === 'ok' || linkState(l.http) === 'unverified').length;
  const uncheckedLinks = links.filter((l) => l.http === null).length;
  const badLinks = links.filter((l) => linkState(l.http) === 'broken').length;
  const appr = f.done.filter(approved).length;
  const internal = f.done.length - visible.length;
  const n = f.done.length;
  const linkParts = [`${goodLinks} proof link${goodLinks === 1 ? ' loads' : 's load'}`];
  if (badLinks) linkParts.push(`${badLinks} return an error and ${badLinks === 1 ? 'is' : 'are'} left out`);
  if (uncheckedLinks) linkParts.push(`${uncheckedLinks} not checked yet and left out`);
  const latest = f.latestReport;
  return {
    tasks,
    goodLinks,
    badLinks,
    uncheckedLinks,
    reportLine: f.report ? `Your ${f.report.month.split(' ')[0]} report is ready in your portal under Reports` : null,
    checks: [
      {
        key: 'tracker',
        label: 'Tracker',
        detail: `${n} task${n === 1 ? '' : 's'} marked Done between ${a} and ${b}${internal ? ` (${internal} internal, not mentioned)` : ''}`,
      },
      { key: 'weekly', label: 'Weekly tables', detail: `${appr} of ${n} approved by a lead or Admin` },
      { key: 'links', label: 'Live links', detail: linkParts.join(', ') },
      {
        key: 'reports',
        label: 'Reports',
        detail: latest ? `${latest.month}: ${latest.status}${latest.hidden ? ' (hidden from client)' : ''}` : 'No report uploaded yet',
      },
    ],
  };
}

const CLOSING = 'All proof links are in your portal under Live Links. Reply here if you have any questions.';

/** The exact format of spec 3.7. */
export function templateMessage(f: WeeklyFacts, c: WeeklyChecks = runChecks(f)): string {
  const bullets = c.tasks.length ? c.tasks.map((t) => `${t} completed`) : ['No client-facing tasks were completed this week'];
  if (c.reportLine) bullets.push(c.reportLine);
  return [
    `Hi ${f.client.name} team,`,
    '',
    `Here is your update for this week (${weekRangeLabel(f.weekStart, f.weekEnd)}):`,
    '',
    ...bullets.map((b) => `• ${b}`),
    '',
    CLOSING,
    '',
    '- Team Pixelizt',
  ].join('\n');
}

/**
 * Accepts an AI draft only if it keeps the frame of the template and each
 * bullet refers to a checked task or the report. Otherwise returns null and the
 * caller uses the template.
 */
export function acceptDraft(draft: string, f: WeeklyFacts, c: WeeklyChecks = runChecks(f)): string | null {
  const text = draft.replace(/\r/g, '').replace(LONG_DASHES, '-').trim();
  const lines = text.split('\n');
  if (lines[0] !== `Hi ${f.client.name} team,`) return null;
  if (!text.includes(`(${weekRangeLabel(f.weekStart, f.weekEnd)}):`)) return null;
  if (!text.endsWith('- Team Pixelizt') || !text.includes(CLOSING)) return null;
  const bullets = lines.filter((l) => l.startsWith('• '));
  if (bullets.length === 0 || bullets.length > c.tasks.length + 1) return null;
  const titles = c.tasks.map((t) => t.toLowerCase());
  for (const b of bullets) {
    const l = b.toLowerCase();
    const ok =
      titles.some((t) => l.includes(t)) || (c.reportLine !== null && l.includes('report')) || (c.tasks.length === 0 && l.includes('no '));
    if (!ok) return null;
  }
  // No invented numbers: every number in a bullet must already be in a task title or the report line.
  const allowed = `${c.tasks.join(' ')} ${c.reportLine ?? ''}`;
  for (const n of bullets.join(' ').match(/\d+/g) ?? []) if (!allowed.includes(n)) return null;
  if (text.length > 1500) return null;
  return text;
}
