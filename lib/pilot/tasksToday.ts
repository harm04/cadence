import { formatDay } from '@/lib/domain/dates';

/** The shape tasks_on_day() returns. Every number in the reply comes from here. */
export interface TasksOnDay {
  dueToday: TaskLine[];
  inProgress: TaskLine[];
  dueTodayCount?: number;
  inProgressCount?: number;
  overdueCount: number;
  own: TaskLine[];
}
export interface TaskLine {
  clientCode: string | null;
  clientName: string | null;
  taskCode: string | null;
  title: string;
  due: string;
}

const MAX = 8;

function line(t: TaskLine): string {
  const who = t.clientCode ? `${t.clientCode} ${t.clientName ?? ''}`.trim() : 'No client';
  return `${who} · ${t.title} · due ${formatDay(t.due)}`;
}

function group(title: string, items: TaskLine[], total: number): string[] {
  if (!items.length) return [];
  const shown = items.slice(0, MAX).map(line);
  const rest = Math.max(total, items.length) - shown.length;
  return [`${title}:`, ...shown, ...(rest > 0 ? [`and ${rest} more.`] : [])];
}

export function formatTasksToday(r: TasksOnDay, name: string, today: string): { text: string; links: { label: string; href: string }[] } {
  const dueN = r.dueTodayCount ?? r.dueToday.length;
  const progN = r.inProgressCount ?? r.inProgress.length;
  const head = `Tasks for ${name} today (${formatDay(today)})`;
  const links = r.dueToday
    .filter((t) => t.clientCode && t.taskCode)
    .slice(0, 3)
    .map((t) => ({ label: `Open ${t.clientCode} ${t.title}`, href: `/tracker?client=${t.clientCode}&task=${t.taskCode}` }));
  if (!dueN && !r.own.length) {
    return {
      text: `${head}\nNothing is due today for ${name}. ${progN} ${progN === 1 ? 'task is' : 'tasks are'} in progress and ${r.overdueCount} ${r.overdueCount === 1 ? 'is' : 'are'} overdue.`,
      links,
    };
  }
  const parts = [
    head,
    ...group('Due today', r.dueToday, dueN),
    ...group('In progress', r.inProgress, progN),
    ...(r.overdueCount ? [`Overdue: ${r.overdueCount} (see Weekly)`] : []),
    ...group('Own tasks', r.own, r.own.length),
  ];
  return { text: parts.join('\n'), links };
}
