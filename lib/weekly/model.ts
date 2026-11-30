/**
 * Weekly table model (spec 3.3). Pure: shared by server, browser and tests.
 * Weeks follow v1.01: Week 1 is days 1-7, Week 2 days 8-14, Week 3 days 15-21
 * and Week 4 runs from the 22nd to the end of the month.
 */
import type { WeeklyRow } from './schema';

export type { WeeklyEntryRow, WeeklyOwnRow, WeeklyRow, WeeklyTable, WeeklyLink, AssignedProject } from './schema';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parts(date: string): { y: number; m: number; d: number } {
  const [y = 1970, m = 1, d = 1] = date.split('-').map(Number);
  return { y, m, d };
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** 1 to 4 for a YYYY-MM-DD date. */
export function weekOfMonth(date: string): 1 | 2 | 3 | 4 {
  const { d } = parts(date);
  if (d <= 7) return 1;
  if (d <= 14) return 2;
  if (d <= 21) return 3;
  return 4;
}

export interface WeekRange {
  week: 1 | 2 | 3 | 4;
  startDay: number;
  endDay: number;
  /** "1-7 Nov 2026" */
  label: string;
}

export function weekRanges(monthStart: string): WeekRange[] {
  const { y, m } = parts(monthStart);
  const last = daysInMonth(y, m);
  const bounds: Array<[1 | 2 | 3 | 4, number, number]> = [
    [1, 1, 7],
    [2, 8, 14],
    [3, 15, 21],
    [4, 22, last],
  ];
  return bounds.map(([week, a, b]) => ({ week, startDay: a, endDay: b, label: `${a}-${b} ${SHORT[m - 1]} ${y}` }));
}

/** "November 2026" */
export function monthLabel(date: string): string {
  const { y, m } = parts(date);
  return `${MONTHS[m - 1]} ${y}`;
}

/** First day of the month as YYYY-MM-DD. */
export function monthStart(date: string): string {
  const { y, m } = parts(date);
  return `${y}-${String(m).padStart(2, '0')}-01`;
}

/** Month starts from `back` months before to `ahead` months after the given month. */
export function monthOptions(today: string, back = 3, ahead = 2): string[] {
  const { y, m } = parts(today);
  const out: string[] = [];
  for (let i = -back; i <= ahead; i += 1) {
    const idx = y * 12 + (m - 1) + i;
    out.push(`${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}-01`);
  }
  return out;
}

/** Week of the month that contains today, or null when today is in another month. */
export function currentWeek(today: string, month: string): 1 | 2 | 3 | 4 | null {
  return monthStart(today) === monthStart(month) ? weekOfMonth(today) : null;
}

export function isApproved(row: WeeklyRow): boolean {
  return row.admin === 'Approved';
}

/** Days late for an open row (deadline passed, not approved). 0 when on time. */
export function daysLate(row: WeeklyRow, today: string): number {
  if (isApproved(row) || (row.kind === 'entry' && row.status === 'Done')) return 0;
  const diff = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${row.due}T00:00:00Z`)) / 86_400_000);
  return diff > 0 ? diff : 0;
}

/**
 * Rows sorted into the four weeks. With `month`, a row due before that month
 * (this week's rows from the month before) goes to Week 1 and one due after
 * it to Week 4, so rows pulled in from the current week still show.
 */
export function groupByWeek(rows: readonly WeeklyRow[], month?: string): Record<1 | 2 | 3 | 4, WeeklyRow[]> {
  const out: Record<1 | 2 | 3 | 4, WeeklyRow[]> = { 1: [], 2: [], 3: [], 4: [] };
  const first = month ? monthStart(month) : null;
  for (const r of rows) {
    const k = first ? monthStart(r.due) : null;
    if (first && k !== first) out[k! < first ? 1 : 4].push(r);
    else out[weekOfMonth(r.due)].push(r);
  }
  for (const k of [1, 2, 3, 4] as const) out[k].sort((a, b) => a.due.localeCompare(b.due));
  return out;
}

/**
 * Due list: rows whose deadline has passed and that Admin has not approved
 * yet. The weekend job moves them into the next week (carried_over_count).
 */
export function dueList(rows: readonly WeeklyRow[], today: string): WeeklyRow[] {
  return rows.filter((r) => daysLate(r, today) > 0);
}

/** Label of the week a carried cell came from, e.g. "Carried from Week 3". */
export function carriedLabel(row: WeeklyRow): string | null {
  if (row.kind !== 'entry' || row.carried === 0) return null;
  return monthStart(row.originalDue) === monthStart(row.due)
    ? `Carried from Week ${weekOfMonth(row.originalDue)}`
    : `Carried from ${SHORT[parts(row.originalDue).m - 1]}`;
}

export interface WeekBlock {
  label: string;
  start: string;
  end: string;
}

function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** The weekly links block for the week that contains `date`, e.g. "Week 4 · 22-30 Nov 2026". */
export function weekBlock(date: string): WeekBlock {
  const { y, m } = parts(date);
  const w = weekRanges(monthStart(date))[weekOfMonth(date) - 1]!;
  return { label: `Week ${w.week} · ${w.label}`, start: iso(y, m, w.startDay), end: iso(y, m, w.endDay) };
}

/** The block "+ Add this week's" creates: this week, or the week after the newest block when this week exists. */
export function nextWeekBlock(today: string, existing: ReadonlyArray<{ label: string; end: string }>): WeekBlock {
  const now = weekBlock(today);
  if (!existing.some((e) => e.label === now.label)) return now;
  const latest = existing.reduce((a, b) => (b.end > a ? b.end : a), now.end);
  const next = new Date(Date.parse(`${latest}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  return weekBlock(next);
}

export const CLIENT_TYPES = ['Restaurant', 'Clinics', 'E-commerce', 'Salon / Spa', 'Real Estate', 'Other'] as const;

/** Off-page tasks offered in the Weekly links "Task" select (prototype list). */
export const WEEKLY_LINK_TASKS = [
  'Image Submission',
  'Business Listing',
  'Blog Posting',
  'Forum',
  'Social Bookmarking',
  'Article Submission',
  'Classifieds',
  'Guest Posting',
  'Profile Creation',
  'Video Submission',
  'PDF Submission',
] as const;
