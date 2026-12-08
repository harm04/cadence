import { can, type Actor, type SimpleAction } from '@/lib/auth/permissions';

/** Sidebar and route metadata (spec section 1). Pure data, safe on server and client. */

export type NavIcon =
  | 'today'
  | 'tracker'
  | 'weekly'
  | 'weeklyLinks'
  | 'chat'
  | 'client360'
  | 'reports'
  | 'portal'
  | 'rules'
  | 'ops'
  | 'manage'
  | 'hiring';

export interface NavItem {
  key: NavIcon;
  label: string;
  /** Label a Team Member sees instead (only Weekly tables changes). */
  memberLabel?: string;
  href: string;
  /** Path prefix that marks this item active. */
  match: string;
  /** Hidden from members and blocked with 403. */
  adminOnly?: boolean;
  /** Shown to Admins and to people on a hiring team. */
  hiringOnly?: boolean;
}

export interface NavSection {
  title: 'Work' | 'Clients' | 'Team' | 'Hiring';
  items: NavItem[];
}

export const NAV: readonly NavSection[] = [
  {
    title: 'Work',
    items: [
      { key: 'today', label: 'Today', href: '/today', match: '/today', adminOnly: true },
      { key: 'tracker', label: 'Tracker', href: '/tracker', match: '/tracker' },
      { key: 'weekly', label: 'Weekly tables', memberLabel: 'My weekly table', href: '/weekly', match: '/weekly/' },
      { key: 'weeklyLinks', label: 'Weekly links', href: '/weekly-links', match: '/weekly-links' },
      { key: 'chat', label: 'Team chat', href: '/chat', match: '/chat' },
    ],
  },
  {
    title: 'Clients',
    items: [
      { key: 'client360', label: 'Client 360', href: '/clients', match: '/clients' },
      { key: 'reports', label: 'Client reports', href: '/reports', match: '/reports' },
      { key: 'portal', label: 'Client portal', href: '/portal-preview', match: '/portal-preview' },
    ],
  },
  {
    title: 'Team',
    items: [
      { key: 'rules', label: 'Rules & blockers', href: '/rules', match: '/rules' },
      { key: 'ops', label: 'Ops & playbook', href: '/ops', match: '/ops' },
      { key: 'manage', label: 'Manage', href: '/manage', match: '/manage', adminOnly: true },
    ],
  },
  {
    title: 'Hiring',
    items: [{ key: 'hiring', label: 'Hiring', href: '/hiring', match: '/hiring', hiringOnly: true }],
  },
];

/** Routes only Admins may open. Middleware answers 403 for everyone else. */
export const ADMIN_ONLY_PREFIXES: readonly string[] = ['/today', '/manage'];

export function isAdminOnlyPath(pathname: string): boolean {
  return ADMIN_ONLY_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function isActive(item: NavItem, pathname: string): boolean {
  if (item.match.endsWith('/')) return pathname === item.match.slice(0, -1) || pathname.startsWith(item.match);
  return pathname === item.match || pathname.startsWith(`${item.match}/`);
}

/** `hiring` is true for people who are on a hiring team (the database says so: has_hiring_access). Admins always see Hiring. */
export function navFor(user: Actor, opts: { hiring?: boolean } = {}): NavSection[] {
  const admin = user.role === 'admin';
  return NAV.map((s) => ({ ...s, items: s.items.filter((i) => (admin || !i.adminOnly) && (admin || !i.hiringOnly || opts.hiring === true)) })).filter((s) => s.items.length > 0);
}

/**
 * Pages that show a "View only" badge when the user cannot edit them
 * (spec section 4: Tracker, Client 360, Client reports, Client portal
 * preview, Weekly links, Rules, Ops).
 */
const EDIT_ACTION_BY_PREFIX: ReadonlyArray<readonly [string, SimpleAction]> = [
  ['/tracker', 'tracker.edit'],
  ['/clients', 'clients.edit'],
  ['/reports', 'reports.manage'],
  ['/portal-preview', 'clients.edit'],
  ['/weekly-links', 'weeklyLinks.edit'],
  ['/rules', 'rules.edit'],
  ['/ops', 'ops.edit'],
];

export function isViewOnlyPath(user: Actor, pathname: string): boolean {
  const hit = EDIT_ACTION_BY_PREFIX.find(([p]) => pathname === p || pathname.startsWith(`${p}/`));
  if (!hit) return false;
  return !can(user, hit[1]);
}

export interface HeaderContext {
  pathname: string;
  isAdmin: boolean;
  myShortName: string;
  clientCount: number;
  taskCount: number;
  /** Today's date in IST, for example "29 Nov 2026". */
  todayLabel: string;
}

export interface PageHeaderText {
  title: string;
  subtitle: string;
}

/** Default title and subtitle for each route, matching the approved prototype. */
export function headerFor(ctx: HeaderContext): PageHeaderText {
  const p = ctx.pathname;
  const starts = (prefix: string) => p === prefix || p.startsWith(`${prefix}/`);
  if (starts('/today')) return { title: 'Today', subtitle: `${ctx.todayLabel} | what needs you today, in order` };
  if (starts('/tracker'))
    return {
      title: 'Tracker',
      subtitle: `Master list · ${ctx.clientCount} clients × ${ctx.taskCount} tasks · newest clients on top · click any cell to open its details`,
    };
  if (starts('/weekly-links'))
    return {
      title: 'Weekly links',
      subtitle: 'Which platforms, keywords and topics to use each week · a lead with Weekly links access adds a new table every week',
    };
  if (starts('/weekly'))
    return ctx.isAdmin
      ? {
          title: 'Weekly tables',
          subtitle: 'One table per person · add as many proof links as needed per task',
        }
      : {
          title: 'My weekly table',
          subtitle: `Signed in as ${ctx.myShortName} · you can add your own tasks and proof links · approvals are view only`,
        };
  if (starts('/chat')) return { title: 'Team chat', subtitle: 'Channels, groups and direct messages for the Pixelizt team' };
  if (starts('/clients')) return { title: 'Client 360', subtitle: 'One client at a time: progress, overdue work, proof links and reports' };
  if (starts('/reports')) return { title: 'Client reports', subtitle: 'Monthly report PDFs and weekly client messages, in one place' };
  if (starts('/portal-preview')) return { title: 'Client portal', subtitle: 'Exactly what each client sees in their portal' };
  if (starts('/rules')) return { title: 'Rules & blockers', subtitle: 'How the tracker works, checklists and what is blocked' };
  if (starts('/ops')) return { title: 'Ops & playbook', subtitle: 'Automations, health and how the team works' };
  if (starts('/manage')) return { title: 'Manage', subtitle: 'Team · Tasks · Clients · edit once and it updates everywhere' };
  return { title: 'Cadence', subtitle: '' };
}

/** Pilot prompts per page (spec section 7): 2 to 3 per screen. */
export function pilotPromptsFor(pathname: string, isAdmin: boolean): string[] {
  const starts = (prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);
  if (starts('/tracker')) return ['Which tasks are overdue?', 'How many tasks do we have?'];
  if (starts('/weekly-links')) return ['Any broken proof links?', 'Which tasks are overdue?'];
  if (starts('/weekly')) return isAdmin ? ['Any broken proof links?', 'Which tasks are overdue?'] : ['Which tasks are overdue?', 'Any broken proof links?'];
  if (starts('/manage')) return ['How many clients do we have?', 'How many team members are there?'];
  if (starts('/clients')) return ['Which clients are at risk?', 'Which tasks are overdue?'];
  if (starts('/reports')) return ['Which clients have no report uploaded?', 'Any broken proof links?'];
  if (starts('/chat')) return ['Which tasks are overdue?', 'Any broken proof links?'];
  return ['Which tasks are overdue?', 'Any broken proof links?', 'Which clients are at risk?'];
}
