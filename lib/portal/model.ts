import { z } from 'zod';
import { formatInTimeZone } from 'date-fns-tz';
import { addBusinessDays, formatDay, IST } from '@/lib/domain/dates';
import { weekRangeLabel } from '@/lib/domain/weeklyMessage';

/**
 * Client portal data model (spec 2.7). Pure functions: the server loads a
 * snapshot with the service role, already limited to one client's
 * client-visible work, and this file shapes it for the Client Site v3 view.
 */

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const portalSnapshotSchema = z.object({
  client: z.object({
    id: z.string().uuid(),
    code: z.string(),
    name: z.string(),
    type: z.string(),
    onboarding: dateStr,
    portalEmail: z.string().nullable(),
  }),
  entries: z.array(
    z.object({
      id: z.string().uuid(),
      status: z.enum(['Due', 'Done', 'NA']).nullable(),
      start: dateStr,
      due: dateStr,
      doneOn: dateStr.nullable().optional(),
      task: z.string(),
      phase: z.string(),
      updated: z.string(),
      links: z.array(z.object({ url: z.string(), code: z.number().int().nullable(), added: z.string() })),
    }),
  ),
  reports: z.array(
    z.object({
      id: z.string().uuid(),
      type: z.string(),
      month: z.string(),
      monthDate: dateStr,
      status: z.enum(['Preparing', 'Ready', 'Sent']),
      fileName: z.string().nullable(),
      uploaded: z.string(),
      hasFile: z.boolean(),
      hasLink: z.boolean(),
    }),
  ),
  messages: z.array(z.object({ id: z.string().uuid(), weekStart: dateStr, body: z.string(), sent: z.string().nullable() })),
});

export type PortalSnapshot = z.infer<typeof portalSnapshotSchema>;

export type Service = 'Google Business Profile' | 'Website' | 'Image posts' | 'Articles' | 'Bookmarks' | 'Listings' | 'Off-page SEO';

/** Service group for a task, as the prototype's SVC rule. */
export function serviceOf(task: string, phase: string): Service {
  if (/GBP|GMB|Review/.test(task + phase)) return 'Google Business Profile';
  if (/Website|Wireframe|Menu|Technical|Speed|Search Console/.test(task)) return 'Website';
  if (/Image/.test(task)) return 'Image posts';
  if (/Article/.test(task)) return 'Articles';
  if (/Bookmark/.test(task)) return 'Bookmarks';
  if (/Listing/.test(task)) return 'Listings';
  return 'Off-page SEO';
}

export type PortalStatus = 'Done' | 'In progress' | 'Planned' | 'Preparing' | 'Ready' | 'Sent';

export interface DoneRow {
  date: string;
  dateIso: string;
  service: Service;
  task: string;
  links: string[];
}

export interface LinkRow {
  date: string;
  dateIso: string;
  service: Service;
  platform: string;
  title: string;
  url: string;
}

export interface UpcomingRow {
  when: string;
  service: Service;
  task: string;
  status: 'In progress' | 'Planned';
}

export interface ReportRow {
  kind: 'report' | 'message';
  id: string;
  date: string;
  sortKey: string;
  title: string;
  sub: string | null;
  status: PortalStatus;
  monthKey: string;
  hasFile: boolean;
  hasLink: boolean;
  body: string | null;
}

export interface PortalModel {
  client: { code: string; name: string; type: string; since: string };
  monthTitle: string;
  lastUpdated: string;
  kpis: { label: string; value: number; hint: string }[];
  workingNow: { service: Service; task: string }[];
  week: { label: string; rows: DoneRow[]; isFallback: boolean };
  workLog: DoneRow[];
  liveLinks: LinkRow[];
  linkTypes: { service: Service; count: number }[];
  comingUp: UpcomingRow[];
  reports: ReportRow[];
  reportMonths: string[];
}

/** "drive.google.com" from a full URL. */
export function platformOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url.replace(/^https?:\/\//, '').split('/')[0] ?? url;
  }
}

/** Monday of the IST week holding a YYYY-MM-DD date. */
export function mondayOf(day: string): string {
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 Sunday
  return addBusinessDays(day, dow === 0 ? -6 : 1 - dow);
}

function monthLabel(day: string): string {
  return formatInTimeZone(new Date(`${day}T12:00:00+05:30`), IST, 'MMMM yyyy');
}

/** The first bullet of a weekly message, shown under its row. */
export function firstBullet(body: string): string | null {
  const line = body.split('\n').find((l) => /^\s*[•*-]\s+/.test(l));
  return line ? line.replace(/^\s*[•*-]\s+/, '').trim() : null;
}

export function buildPortalModel(s: PortalSnapshot, today: string, now: Date = new Date()): PortalModel {
  const monthStart = `${today.slice(0, 7)}-01`;
  const weekStart = mondayOf(today);
  const weekEnd = addBusinessDays(weekStart, 6);

  const done: DoneRow[] = s.entries
    .filter((e) => e.status === 'Done')
    .map((e) => ({
      // Done is Done: work finished ahead of its due date shows too, dated by when it was finished.
      date: formatDay(e.doneOn ?? (e.due < today ? e.due : today)),
      dateIso: e.doneOn ?? (e.due < today ? e.due : today),
      service: serviceOf(e.task, e.phase),
      task: e.task,
      links: e.links.map((l) => l.url),
    }))
    .sort((a, b) => (a.dateIso === b.dateIso ? a.task.localeCompare(b.task) : b.dateIso.localeCompare(a.dateIso)));

  const inProgress = s.entries.filter((e) => e.status === 'Due' && e.start <= today);
  const planned = s.entries
    .filter((e) => e.status !== 'NA' && e.status !== 'Done' && e.start > today && e.start <= addBusinessDays(today, 14))
    .sort((a, b) => a.start.localeCompare(b.start));

  const thisMonth = done.filter((d) => d.dateIso >= monthStart);
  const count = (svc: Service) => thisMonth.filter((d) => d.service === svc).reduce((n, d) => n + Math.max(d.links.length, 1), 0);

  const weekRows = done.filter((d) => d.dateIso >= weekStart && d.dateIso <= weekEnd);
  const liveLinks: LinkRow[] = done.flatMap((d) =>
    d.links.map((url) => ({
      date: d.date,
      dateIso: d.dateIso,
      service: d.service,
      platform: platformOf(url),
      title: `${s.client.name} · ${d.task}`,
      url,
    })),
  );
  const typeCounts = new Map<Service, number>();
  for (const l of liveLinks) typeCounts.set(l.service, (typeCounts.get(l.service) ?? 0) + 1);

  const reports: ReportRow[] = [
    ...s.reports
      .filter((r) => r.hasFile || r.hasLink)
      .map<ReportRow>((r) => ({
        kind: 'report',
        id: r.id,
        date: formatDay(r.uploaded),
        sortKey: r.uploaded,
        title: `${r.type} · ${r.month}`,
        sub: r.fileName,
        status: r.status,
        monthKey: r.month,
        hasFile: r.hasFile,
        hasLink: r.hasLink,
        body: null,
      })),
    ...s.messages.map<ReportRow>((m) => {
      const end = addBusinessDays(m.weekStart, 6);
      return {
        kind: 'message',
        id: m.id,
        date: formatDay(m.sent ?? m.weekStart),
        sortKey: m.sent ?? `${m.weekStart}T00:00:00Z`,
        title: `Weekly update · ${weekRangeLabel(m.weekStart, end)}`,
        sub: firstBullet(m.body),
        status: 'Sent',
        monthKey: monthLabel(m.weekStart),
        hasFile: false,
        hasLink: false,
        body: m.body,
      };
    }),
  ].sort((a, b) => b.sortKey.localeCompare(a.sortKey));
  const reportMonths = [...new Set(reports.map((r) => r.monthKey))];

  const stamps = [
    ...s.entries.map((e) => e.updated),
    ...s.entries.flatMap((e) => e.links.map((l) => l.added)),
    ...s.reports.map((r) => r.uploaded),
    ...s.messages.flatMap((m) => (m.sent ? [m.sent] : [])),
  ]
    .map((t) => new Date(t).getTime())
    .filter((t) => Number.isFinite(t) && t <= now.getTime());
  const last = stamps.length ? new Date(Math.max(...stamps)) : now;

  return {
    client: { code: s.client.code, name: s.client.name, type: s.client.type, since: formatDay(s.client.onboarding) },
    monthTitle: monthLabel(today),
    lastUpdated: formatInTimeZone(last, IST, 'd MMM yyyy, h:mm a'),
    kpis: [
      { label: 'Live links', value: thisMonth.reduce((n, d) => n + d.links.length, 0), hint: 'Public pages with proof' },
      { label: 'GBP updates', value: count('Google Business Profile'), hint: 'Google Business Profile updates published' },
      { label: 'Articles', value: count('Articles'), hint: 'Articles published' },
      { label: 'Image posts', value: count('Image posts'), hint: 'Image posts published' },
      { label: 'Bookmarks', value: count('Bookmarks'), hint: 'Bookmarks submitted' },
      { label: 'Listings', value: count('Listings'), hint: 'Listings created' },
    ],
    workingNow: inProgress.slice(0, 4).map((e) => ({ service: serviceOf(e.task, e.phase), task: e.task })),
    week: {
      label: `${weekRangeLabel(weekStart, weekEnd)} ${weekEnd.slice(0, 4)}`,
      rows: weekRows.length ? weekRows : done.slice(0, 4),
      isFallback: weekRows.length === 0,
    },
    workLog: done,
    liveLinks,
    linkTypes: [...typeCounts.entries()].map(([service, n]) => ({ service, count: n })),
    comingUp: [
      ...inProgress.map<UpcomingRow>((e) => ({
        when: 'This week',
        service: serviceOf(e.task, e.phase),
        task: e.task,
        status: 'In progress',
      })),
      ...planned.map<UpcomingRow>((e) => ({
        when: `Week of ${formatDay(mondayOf(e.start), false)}`,
        service: serviceOf(e.task, e.phase),
        task: e.task,
        status: 'Planned',
      })),
    ],
    reports,
    reportMonths,
  };
}
