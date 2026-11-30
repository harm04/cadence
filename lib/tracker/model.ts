/**
 * Tracker grid model (spec 2.5). Pure functions only, shared by the server
 * (initial load), the browser (filters, realtime patches) and the tests.
 */
import { addBusinessDays, clientMonth, daysBetween } from '@/lib/domain/dates';

export type TrackerStatus = 'Done' | 'Due' | 'NA';
export type CellStatus = TrackerStatus | null;

const CODE_TO_STATUS: Readonly<Record<string, CellStatus>> = { D: 'Done', U: 'Due', N: 'NA', '.': null };

export function statusFromCode(code: string | undefined): CellStatus {
  return CODE_TO_STATUS[code ?? '.'] ?? null;
}

export function statusToCode(status: CellStatus): string {
  if (status === 'Done') return 'D';
  if (status === 'Due') return 'U';
  if (status === 'NA') return 'N';
  return '.';
}

export type { GridTask, RawGrid, RawGridClient } from './schema';
import type { GridTask, RawGrid, RawGridClient } from './schema';

export interface GridClient {
  id: string;
  code: string;
  name: string;
  onboarding: string;
  /** One entry per task, in task column order. */
  statuses: CellStatus[];
  proof: boolean[];
  visible: boolean[];
}

export interface Phase {
  seq: number;
  code: string;
  name: string;
  /** "P2 · Launch & optimization" */
  label: string;
  /** "P2 M2" for the collapsed column. */
  short: string;
  /** Indexes into the task list. */
  taskIndexes: number[];
}

export interface Grid {
  tasks: GridTask[];
  clients: GridClient[];
  phases: Phase[];
  today: string;
  taskIndexById: Map<string, number>;
  clientIndexById: Map<string, number>;
}

export function decodeClient(raw: RawGridClient, taskCount: number): GridClient {
  const statuses: CellStatus[] = new Array<CellStatus>(taskCount);
  const proof: boolean[] = new Array<boolean>(taskCount);
  const visible: boolean[] = new Array<boolean>(taskCount);
  for (let i = 0; i < taskCount; i += 1) {
    statuses[i] = statusFromCode(raw.s[i]);
    proof[i] = raw.p[i] === '1';
    visible[i] = raw.v[i] === '1';
  }
  return { id: raw.id, code: raw.code, name: raw.name, onboarding: raw.onboarding, statuses, proof, visible };
}

export function buildPhases(tasks: readonly GridTask[]): Phase[] {
  const phases: Phase[] = [];
  tasks.forEach((t, i) => {
    let p = phases[phases.length - 1];
    if (!p || p.seq !== t.phaseSeq) {
      const month = t.phaseName.match(/\bM\d+\b/);
      p = {
        seq: t.phaseSeq,
        code: t.phaseCode,
        name: t.phaseName,
        label: `${t.phaseCode} · ${t.phaseName}`,
        short: month ? `${t.phaseCode} ${month[0]}` : t.phaseCode,
        taskIndexes: [],
      };
      phases.push(p);
    }
    p.taskIndexes.push(i);
  });
  return phases;
}

export function buildGrid(raw: RawGrid): Grid {
  const tasks = raw.tasks;
  const clients = raw.clients.map((c) => decodeClient(c, tasks.length));
  return {
    tasks,
    clients,
    phases: buildPhases(tasks),
    today: raw.today,
    taskIndexById: new Map(tasks.map((t, i) => [t.id, i])),
    clientIndexById: new Map(clients.map((c, i) => [c.id, i])),
  };
}

/** Start and end of a cell's window: onboarding date plus the task offsets. */
export function cellWindow(client: Pick<GridClient, 'onboarding'>, task: Pick<GridTask, 'start' | 'end'>) {
  return { start: addBusinessDays(client.onboarding, task.start), end: addBusinessDays(client.onboarding, task.end) };
}

/** Overdue: still Due more than 7 days after the window ended (spec 3.1). */
export function isOverdue(status: CellStatus, end: string, today: string): boolean {
  return status === 'Due' && daysBetween(end, today) > 7;
}

/**
 * Month-check badge for the client column (spec 2.5).
 * Months 3, 6, 9 and 12 show "3rd mo", "6th mo" and so on. In the month just
 * before one of those, "check ≤14d" shows once the check is 14 days or less away.
 */
export type MonthBadge = { kind: 'month'; month: 3 | 6 | 9 | 12; label: string } | { kind: 'soon'; label: string } | null;

export function monthBadge(onboarding: string, today: string): MonthBadge {
  const m = clientMonth(onboarding, today);
  if (m === 3 || m === 6 || m === 9 || m === 12) return { kind: 'month', month: m, label: m === 3 ? '3rd mo' : `${m}th mo` };
  if (m === 2 || m === 5 || m === 8 || m === 11) {
    const nextMonthStarts = addBusinessDays(onboarding, m * 30);
    if (daysBetween(today, nextMonthStarts) <= 14) return { kind: 'soon', label: 'check ≤14d' };
  }
  return null;
}

/** Share of tasks already started for this client that are Done (progress bar). */
export function clientProgress(client: GridClient, tasks: readonly GridTask[], today: string): number {
  let started = 0;
  let done = 0;
  const elapsed = daysBetween(client.onboarding, today);
  tasks.forEach((t, i) => {
    if (t.start <= elapsed) {
      started += 1;
      if (client.statuses[i] === 'Done') done += 1;
    }
  });
  return started === 0 ? 0 : done / started;
}

export type StatusFilter = 'All' | 'Done' | 'Due' | 'NA' | 'Empty' | 'Overdue';
export type WindowFilter = '14' | 'any';

export interface TrackerFilters {
  status: StatusFilter;
  monthChecks: boolean;
  phaseSeq: number | null;
  ownerId: string | null;
  clientId: string | null;
  window: WindowFilter;
}

export const DEFAULT_FILTERS: TrackerFilters = {
  status: 'All',
  monthChecks: false,
  phaseSeq: null,
  ownerId: null,
  clientId: null,
  window: '14',
};

export type StatusCounts = Record<Exclude<StatusFilter, 'All'>, number>;

/** Cells counted by "All": every status bucket, so it adds up with the other chips (QA item 24). */
export function allCount(c: StatusCounts): number {
  return c.Done + c.Due + c.NA + c.Empty;
}

const STATUS_FILTERS: readonly StatusFilter[] = ['All', 'Done', 'Due', 'NA', 'Empty', 'Overdue'];

/**
 * Filters from the Tracker URL (QA item 24): status, months=1, phase, owner,
 * in (client code), window=any. ?filter=overdue (links from Today) still works.
 * Unknown values are ignored.
 */
export function filtersFromQuery(
  q: Record<string, string | undefined>,
  grid: { clients: ReadonlyArray<{ id: string; client_code?: string; code?: string }>; phases?: ReadonlyArray<{ phase_seq?: number; seq?: number }> },
): Partial<TrackerFilters> {
  const out: Partial<TrackerFilters> = {};
  if (q.filter === 'overdue') {
    out.status = 'Overdue';
    out.window = 'any';
  }
  if (q.status && (STATUS_FILTERS as readonly string[]).includes(q.status)) out.status = q.status as StatusFilter;
  if (q.months === '1') out.monthChecks = true;
  if (q.phase && /^\d{1,4}$/.test(q.phase)) out.phaseSeq = Number(q.phase);
  if (q.owner && /^[0-9a-f-]{36}$/i.test(q.owner)) out.ownerId = q.owner;
  if (q.in) {
    const c = grid.clients.find((x) => (x.client_code ?? x.code) === q.in);
    if (c) out.clientId = c.id;
  }
  if (q.window === 'any') out.window = 'any';
  return out;
}

/** Whether a cell is inside the Window filter: its window starts within 14 days. */
export function inWindow(client: GridClient, task: GridTask, today: string, window: WindowFilter): boolean {
  if (window === 'any') return true;
  return task.start - daysBetween(client.onboarding, today) <= 14;
}

/**
 * Live counts for the status filter over the visible clients. Cells outside
 * the Window filter are not counted; Overdue counts every Due cell more than
 * 7 days past its end.
 */
export function statusCounts(grid: Grid, clients: readonly GridClient[], filters: TrackerFilters): StatusCounts {
  const counts: StatusCounts = { Done: 0, Due: 0, NA: 0, Empty: 0, Overdue: 0 };
  for (const c of clients) {
    const elapsed = daysBetween(c.onboarding, grid.today);
    grid.tasks.forEach((t, i) => {
      if (filters.phaseSeq !== null && t.phaseSeq !== filters.phaseSeq) return;
      if (filters.ownerId !== null && !t.owners.includes(filters.ownerId)) return;
      const st = c.statuses[i] ?? null;
      if (st === 'Due' && elapsed - t.end > 7) counts.Overdue += 1;
      if (filters.window === '14' && t.start - elapsed > 14) return;
      if (st === 'Done') counts.Done += 1;
      else if (st === 'Due') counts.Due += 1;
      else if (st === 'NA') counts.NA += 1;
      else counts.Empty += 1;
    });
  }
  return counts;
}

/** Clients shown as rows after the Client and month-check filters. */
export function visibleClients(grid: Grid, filters: TrackerFilters): GridClient[] {
  return grid.clients.filter((c) => {
    if (filters.clientId !== null && c.id !== filters.clientId) return false;
    if (filters.monthChecks && monthBadge(c.onboarding, grid.today) === null) return false;
    return true;
  });
}

/** True when a cell does not match the status, owner or window filters (it is dimmed, not hidden). */
export function isDimmed(grid: Grid, client: GridClient, taskIndex: number, filters: TrackerFilters): boolean {
  const task = grid.tasks[taskIndex];
  if (!task) return true;
  if (filters.ownerId !== null && !task.owners.includes(filters.ownerId)) return true;
  if (filters.status === 'All') return false;
  const st = client.statuses[taskIndex] ?? null;
  if (filters.status === 'Overdue') {
    const { end } = cellWindow(client, task);
    return !isOverdue(st, end, grid.today);
  }
  if (!inWindow(client, task, grid.today, filters.window)) return true;
  if (filters.status === 'Empty') return st !== null;
  return st !== filters.status;
}

export const LEFT_COL = 168;
export const TASK_COL = 120;
export const PHASE_COL = 40;
export const ROW_H = 50;
export const HEADER_ROWS = { phase: 30, owner: 24, title: 52, when: 22 } as const;
export const HEADER_H = HEADER_ROWS.phase + HEADER_ROWS.owner + HEADER_ROWS.title + HEADER_ROWS.when;

export type GridColumn =
  | { kind: 'task'; taskIndex: number; phaseSeq: number; width: number }
  | { kind: 'phase'; phaseSeq: number; width: number };

/** Columns after collapsing phases and applying the Phase filter. */
export function buildColumns(grid: Grid, collapsed: ReadonlySet<number>, phaseSeq: number | null): GridColumn[] {
  const cols: GridColumn[] = [];
  for (const p of grid.phases) {
    if (phaseSeq !== null && p.seq !== phaseSeq) continue;
    if (collapsed.has(p.seq)) cols.push({ kind: 'phase', phaseSeq: p.seq, width: PHASE_COL });
    else for (const i of p.taskIndexes) cols.push({ kind: 'task', taskIndex: i, phaseSeq: p.seq, width: TASK_COL });
  }
  return cols;
}

/** The weekly table a cell lands in: "Member 4 / Member 5 · Dec 2026 · Week 1" (Week 4 runs to month end). */
export function weeklyTableLabel(ownerLabel: string, due: string): string {
  const [y, m, d] = due.split('-').map(Number);
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][(m ?? 1) - 1];
  const week = Math.min(4, Math.ceil((d ?? 1) / 7));
  return `${ownerLabel} · ${month} ${y} · Week ${week}`;
}
