import { formatTasksToday, type TasksOnDay } from '@/lib/pilot/tasksToday';
import { weeklyTabLabel, weeklyTabSlug } from '@/components/shell/types';
import { linkState } from '@/lib/tracker/linkState';
import { CLIENT_SERVICES, findService } from '@/lib/clients/services';
import 'server-only';
import { can, pilotDenial } from '@/lib/auth/permissions';
import type { StaffUser } from '@/lib/auth/session';
import { addBusinessDays, formatDay, todayIst } from '@/lib/domain/dates';
import { createClient, type ServerSupabase } from '@/lib/supabase/server';
import { setTrackerStatus } from '@/lib/actions/tracker';
import { addMemberTask, addWeeklyLink, setAssignment } from '@/lib/actions/weekly';
import { resolveClient, resolveName, similarity, splitClientTask, type Resolution } from './fuzzy';
import type { ToolCall } from './intent';
import { runHiringTool } from './hiringTools';

/**
 * Runs one Pilot tool for the signed-in user (spec 7). Reads use the user's
 * session (RLS). Changes go through the same Server Actions as the screens,
 * after the same can() checks, so Pilot can never do more than the UI.
 */

export interface ToolOutcome {
  text: string;
  changed: boolean;
  ok: boolean;
  links?: { label: string; href: string }[];
}

interface Client {
  id: string;
  code: string;
  name: string;
  archived: boolean;
}
interface Person {
  id: string;
  name: string;
  short: string;
  weeklyTab: string;
}
interface Task {
  id: string;
  code: string;
  title: string;
  phase: string;
}

const LIST = 8;

/** Active clients, plus archived ones when asked, so an exact archived name can be recognised. */
async function clients(sb: ServerSupabase, withArchived = false): Promise<Client[]> {
  let q = sb.from('clients').select('id, client_code, name, archived_at').order('sort_order');
  if (!withArchived) q = q.is('archived_at', null);
  const { data } = await q;
  return (data ?? []).map((c) => ({ id: c.id, code: c.client_code, name: c.name, archived: c.archived_at != null }));
}
async function people(sb: ServerSupabase): Promise<Person[]> {
  const { data } = await sb.from('team_public').select('id, name, short_name, weekly_tab, is_active').eq('is_active', true).order('sort_order');
  return (data ?? []).map((p) => ({ id: p.id, name: p.name, short: p.short_name, weeklyTab: weeklyTabLabel({ short_name: p.short_name, weekly_tab: p.weekly_tab }) }));
}
async function tasks(sb: ServerSupabase): Promise<Task[]> {
  const { data } = await sb
    .from('tasks_master')
    .select('id, task_code, title, phase_name')
    .is('archived_at', null)
    .order('phase_seq')
    .order('sort_order');
  return (data ?? []).map((t) => ({ id: t.id, code: t.task_code, title: t.title, phase: t.phase_name }));
}

function many<T>(what: string, options: T[], label: (t: T) => string): ToolOutcome {
  return {
    ok: false,
    changed: false,
    text: `More than one ${what} matches: ${options.map(label).join(', ')}. Say which one. Nothing was changed.`,
  };
}
function none(what: string, name: string): ToolOutcome {
  return { ok: false, changed: false, text: `I could not find a ${what} called "${name}". Nothing was changed.` };
}

function pickClient(list: Client[], name: string): Resolution<Client> {
  return resolveClient(name, list);
}
const REFUSE_ARCHIVED = (c: Client) => `${c.name} is archived, so I did not change anything. Restore it in Manage first.`;
function pickPerson(list: Person[], name: string, me: StaffUser): Resolution<Person> {
  if (/^(me|my|myself|i)$/i.test(name.trim())) {
    const self = list.find((p) => p.id === me.id);
    return self ? { kind: 'one', item: self, score: 1 } : { kind: 'none' };
  }
  return resolveName(name, list, (p) => [p.short, p.name, p.name.split(' ')[0] ?? p.name]);
}

/** For tasks that share a title (Image Submission appears in several phases), pick the one in play now. */
async function pickEntry(sb: ServerSupabase, client: Client, candidates: Task[]) {
  const { data } = await sb
    .from('tracker_entries')
    .select('id, task_id, status, start_date, due_date')
    .eq('client_id', client.id)
    .in(
      'task_id',
      candidates.map((t) => t.id),
    );
  const today = todayIst();
  const rows = (data ?? []).map((e) => ({ ...e, task: candidates.find((t) => t.id === e.task_id) as Task }));
  const rank = (e: (typeof rows)[number]) =>
    e.status === 'Due'
      ? 0
      : e.start_date <= today && e.due_date >= today
        ? 1
        : e.status === null && e.start_date > today
          ? 2
          : e.status === null
            ? 3
            : 4;
  rows.sort((a, b) => rank(a) - rank(b) || a.start_date.localeCompare(b.start_date));
  return rows[0] ?? null;
}

async function resolveCell(sb: ServerSupabase, args: Record<string, string | undefined>) {
  const [cl, tk] = await Promise.all([clients(sb, true), tasks(sb)]);
  let clientName = args.client?.trim();
  let taskName = args.task?.trim();
  if ((!clientName || !taskName) && args.target) {
    const split = splitClientTask(
      args.target,
      (s) => Math.max(0, ...cl.map((c) => Math.max(similarity(s, c.name), similarity(s, c.code)))),
      (s) => Math.max(0, ...tk.map((t) => similarity(s, t.title))),
    );
    if (split) {
      clientName = clientName || split.client;
      taskName = taskName || split.task;
    }
  }
  if (!clientName) return { error: none('client', args.target ?? '') };
  const c = pickClient(cl, clientName);
  if (c.kind === 'none') return { error: none('client', clientName) };
  if (c.kind === 'many') return { error: many('client', c.options, (x) => `${x.name} (${x.code})`) };
  if (c.item.archived) return { error: { ok: false, changed: false, text: REFUSE_ARCHIVED(c.item) } };
  if (!taskName) return { error: none('task', args.target ?? '') };
  const scored = tk.map((t) => ({ t, s: Math.max(similarity(taskName as string, t.title), similarity(taskName as string, t.code)) }));
  const top = Math.max(0, ...scored.map((x) => x.s));
  if (top < 0.62) return { error: none('task', taskName) };
  const best = scored.filter((x) => top - x.s < 0.001).map((x) => x.t);
  const titles = new Set(best.map((t) => t.title.toLowerCase()));
  if (titles.size > 1) return { error: many('task', best.slice(0, 5), (t) => `${t.title} (${t.code})`) };
  const entry = await pickEntry(sb, c.item, best);
  if (!entry) return { error: none('Tracker cell', `${c.item.name} ${taskName}`) };
  return { client: c.item, entry };
}

export async function runTool(user: StaffUser, call: ToolCall, request: string): Promise<ToolOutcome> {
  const sb = await createClient();
  const a = call.args;
  const today = todayIst();

  switch (call.name) {
    case 'hiring_pipeline':
    case 'candidate_lookup':
    case 'interviews_today':
    case 'pending_scorecards':
    case 'hiring_funnel':
    case 'draft_email':
    case 'summarise_candidate':
      return runHiringTool(user, call);

    case 'get_counts': {
      const what = (a.what ?? 'clients').toLowerCase();
      if (what.startsWith('task')) {
        const { count, error } = await sb.from('tasks_master').select('id', { count: 'exact', head: true }).is('archived_at', null);
        if (error) return { ok: false, changed: false, text: 'I could not read the task list just now. Try again.' };
        const n = count ?? 0;
        return { ok: true, changed: false, text: `Cadence has ${n} active ${n === 1 ? 'task' : 'tasks'} in the master list. Each one has a Tracker cell for every client.` };
      }
      if (what.startsWith('phase')) {
        const { data, error } = await sb.from('phases_v').select('phase_seq, phase_code, phase_name').order('phase_seq');
        if (error) return { ok: false, changed: false, text: 'I could not read the phases just now. Try again.' };
        const n = data?.length ?? 0;
        return {
          ok: true,
          changed: false,
          text: `Cadence has ${n} ${n === 1 ? 'phase' : 'phases'}${n ? `: ${(data ?? []).map((p) => `${p.phase_code} ${p.phase_name}`).join(', ')}` : ''}.`,
        };
      }
      if (what.startsWith('team') || what.startsWith('member') || what === 'people') {
        const team = await people(sb);
        const n = team.length;
        return { ok: true, changed: false, text: `The team has ${n} active ${n === 1 ? 'member' : 'members'}: ${team.map((p) => p.name).join(', ')}.` };
      }
      const { count, error } = await sb.from('clients').select('id', { count: 'exact', head: true }).is('archived_at', null);
      if (error) return { ok: false, changed: false, text: 'I could not read the client list just now. Try again.' };
      const n = count ?? 0;
      return {
        ok: true,
        changed: false,
        text: `You can see ${n} active ${n === 1 ? 'client' : 'clients'}${user.role === 'admin' ? '' : ' (the clients assigned to you)'}.`,
        links: [{ label: 'Open the Tracker', href: '/tracker' }],
      };
    }

    case 'get_todays_tasks': {
      const who = (a.member ?? 'me').trim() || 'me';
      const pp = await people(sb);
      const day = todayIst();
      if (/^(everyone|everybody|team|all|the team)$/i.test(who)) {
        if (user.role !== 'admin') return { ok: false, changed: false, text: pilotDenial(request) };
        const lines: string[] = [];
        for (const m of pp) {
          const { data } = await sb.rpc('tasks_on_day', { p_user_id: m.id, p_day: day });
          if (!data) continue;
          const r = data as unknown as TasksOnDay;
          lines.push(`${m.name}: ${r.dueTodayCount ?? r.dueToday.length} due today, ${r.inProgressCount ?? r.inProgress.length} in progress, ${r.overdueCount} overdue`);
        }
        return { ok: true, changed: false, text: `Team tasks today (${formatDay(day)})\n${lines.join('\n')}`, links: [{ label: 'Open Today', href: '/today' }] };
      }
      const p = pickPerson(pp, who, user);
      if (p.kind === 'none') return none('team member', who);
      if (p.kind === 'many') return many('team member', p.options, (x) => x.name);
      if (!can(user, 'weekly.view', { memberIds: [p.item.id] })) return { ok: false, changed: false, text: pilotDenial(request) };
      const { data, error } = await sb.rpc('tasks_on_day', { p_user_id: p.item.id, p_day: day });
      if (error || !data) return { ok: false, changed: false, text: 'I could not read the tasks just now. Try again.' };
      const f = formatTasksToday(data as unknown as TasksOnDay, p.item.name, day);
      return {
        ok: true,
        changed: false,
        text: f.text,
        links: [...f.links, { label: 'Open weekly table', href: `/weekly/${weeklyTabSlug(p.item.weeklyTab)}` }],
      };
    }

    case 'list_clients_by_service': {
      const svc = findService(a.service ?? '');
      if (!svc) return { ok: false, changed: false, text: `Services are: ${CLIENT_SERVICES.join(', ')}. Which one?` };
      const { data } = await sb.from('clients').select('client_code, name, services').is('archived_at', null).contains('services', [svc]).order('sort_order');
      const rows = data ?? [];
      return {
        ok: true,
        changed: false,
        text: rows.length ? `${rows.length} ${rows.length === 1 ? 'client has' : 'clients have'} ${svc}: ${rows.map((r) => `${r.name} (${r.client_code})`).join(', ')}.` : `No active client has ${svc} yet.`,
        links: [{ label: 'Open Manage', href: '/manage' }],
      };
    }

    case 'get_client_summary': {
      const name = (a.client ?? '').trim();
      if (!name) return { ok: false, changed: false, text: 'Which client? Give a name or a code such as PXL-001.' };
      const c = pickClient(await clients(sb, true), name);
      if (c.kind === 'none') return { ok: false, changed: false, text: `I could not find a client called "${name}".` };
      if (c.kind === 'many') return { ok: false, changed: false, text: `More than one client matches: ${c.options.map((x) => `${x.name} (${x.code})`).join(', ')}. Say which one.` };
      const cutoff = addBusinessDays(today, -7);
      const [{ data: cells, error }, { data: assigned }, { data: svcRow }] = await Promise.all([
        sb.from('tracker_entries').select('status, due_date, tasks_master!inner(archived_at)').eq('client_id', c.item.id).is('tasks_master.archived_at', null),
        sb.from('client_assignments').select('team_public!inner(name, role, is_active)').eq('client_id', c.item.id),
        sb.from('clients').select('services').eq('id', c.item.id).maybeSingle(),
      ]);
      if (error) return { ok: false, changed: false, text: 'I could not read the Tracker just now. Try again.' };
      const rows = (cells ?? []) as unknown as { status: 'Done' | 'Due' | 'NA' | null; due_date: string }[];
      const n = { Done: 0, Due: 0, NA: 0, empty: 0, overdue: 0 };
      for (const r of rows) {
        if (r.status === 'Done') n.Done += 1;
        else if (r.status === 'Due') {
          n.Due += 1;
          if (r.due_date < cutoff) n.overdue += 1;
        } else if (r.status === 'NA') n.NA += 1;
        else n.empty += 1;
      }
      const team = ((assigned ?? []) as unknown as { team_public: { name: string; role: string; is_active: boolean } }[])
        .map((x) => x.team_public)
        .filter((p) => p.is_active && p.role !== 'admin')
        .map((p) => p.name);
      return {
        ok: true,
        changed: false,
        text: `${c.item.archived ? `${c.item.name} is archived. Its data as it stood: ` : ''}${c.item.code} ${c.item.name}: ${n.Done} Done, ${n.Due} Due (${n.overdue} overdue), ${n.NA} NA, ${n.empty} not marked, out of ${rows.length} Tracker cells. Assigned team: ${team.length ? team.join(', ') : 'nobody yet'}. Services: ${svcRow?.services?.length ? svcRow.services.join(', ') : 'none set'}.`,
        links: [{ label: `Client 360 · ${c.item.name}`, href: `/clients/${c.item.code}` }],
      };
    }

    case 'get_overdue': {
      const cutoff = addBusinessDays(today, -7);
      let q = sb
        .from('tracker_entries')
        .select('due_date, clients!inner(client_code, name, archived_at), tasks_master!inner(title, task_code, archived_at)', {
          count: 'exact',
        })
        .eq('status', 'Due')
        .lt('due_date', cutoff)
        .is('tasks_master.archived_at', null)
        .order('due_date')
        .limit(LIST);
      let scope = '';
      if (a.client) {
        const c = pickClient(await clients(sb, true), a.client);
        if (c.kind !== 'one') return c.kind === 'many' ? many('client', c.options, (x) => x.name) : none('client', a.client);
        q = q.eq('client_id', c.item.id);
        scope = c.item.archived ? ` for ${c.item.name} (archived)` : ` for ${c.item.name}`;
      } else {
        q = q.is('clients.archived_at', null);
      }
      const { data, count, error } = await q;
      if (error) return { ok: false, changed: false, text: 'I could not read the Tracker just now. Try again.' };
      const rows = (data ?? []) as unknown as {
        due_date: string;
        clients: { client_code: string; name: string };
        tasks_master: { title: string; task_code: string };
      }[];
      const n = count ?? rows.length;
      if (!n)
        return { ok: true, changed: false, text: `No tasks are overdue${scope}. Overdue means Due more than 7 days past the end date.` };
      const lines = rows.map(
        (r) => `${r.clients.client_code} ${r.clients.name} · ${r.tasks_master.title} · ended ${formatDay(r.due_date)}`,
      );
      return {
        ok: true,
        changed: false,
        text: `${n} ${n === 1 ? 'task is' : 'tasks are'} overdue${scope} (Due more than 7 days past the end date).\n${lines.join('\n')}${n > rows.length ? `\nand ${n - rows.length} more.` : ''}`,
        links: rows.slice(0, 3).map((r) => ({
          label: `Open ${r.clients.client_code} ${r.tasks_master.title}`,
          href: `/tracker?client=${r.clients.client_code}&task=${r.tasks_master.task_code}`,
        })),
      };
    }

    case 'get_broken_links': {
      const { data, error } = await sb
        .from('evidence_links')
        .select('url, http_status, tracker_entries(clients(client_code, name), tasks_master(title)), member_tasks(title, clients(name))')
        .in('http_status', [404, 410])
        .order('last_checked_at', { ascending: false })
        .limit(50);
      const { data: checked } = await sb.from('evidence_links').select('http_status').not('http_status', 'is', null).limit(5000);
      const unver = (checked ?? []).filter((r) => linkState(r.http_status) === 'unverified').length;
      const unverLine = unver ? ` ${unver} ${unver === 1 ? 'link' : 'links'} could not be verified from here (the site did not allow Cadence to check).` : '';
      if (error) return { ok: false, changed: false, text: 'I could not read the proof links just now. Try again.' };
      type Row = {
        url: string;
        http_status: number;
        tracker_entries: { clients: { client_code: string; name: string } | null; tasks_master: { title: string } | null } | null;
        member_tasks: { title: string; clients: { name: string } | null } | null;
      };
      const rows = (data ?? []) as unknown as Row[];
      if (!rows.length) return { ok: true, changed: false, text: `No broken proof links.${unverLine}` };
      const lines = rows.slice(0, LIST).map((r) => {
        const where = r.tracker_entries
          ? `${r.tracker_entries.clients?.name ?? 'Client'} · ${r.tracker_entries.tasks_master?.title ?? 'Task'}`
          : `${r.member_tasks?.clients?.name ?? 'Weekly task'} · ${r.member_tasks?.title ?? ''}`;
        return `${where} · gone (${r.http_status}) · ${r.url}`;
      });
      return {
        ok: true,
        changed: false,
        text: `${rows.length} proof ${rows.length === 1 ? 'link is' : 'links are'} not loading.\n${lines.join('\n')}${rows.length > LIST ? `\nand ${rows.length - LIST} more.` : ''}${unverLine ? `\n${unverLine.trim()}` : ''}`,
      };
    }

    case 'get_at_risk_clients': {
      const cutoff = addBusinessDays(today, -7);
      const [cl, { data: overdue }, { data: broken }] = await Promise.all([
        clients(sb),
        sb.from('tracker_entries').select('client_id').eq('status', 'Due').lt('due_date', cutoff).limit(5000),
        sb
          .from('evidence_links')
          .select('tracker_entries!inner(client_id)')
          .in('http_status', [404, 410])
          .limit(5000),
      ]);
      const od = new Map<string, number>();
      for (const r of overdue ?? []) od.set(r.client_id, (od.get(r.client_id) ?? 0) + 1);
      const bl = new Map<string, number>();
      for (const r of (broken ?? []) as unknown as { tracker_entries: { client_id: string } }[])
        bl.set(r.tracker_entries.client_id, (bl.get(r.tracker_entries.client_id) ?? 0) + 1);
      const risky = cl
        .map((c) => ({ c, o: od.get(c.id) ?? 0, b: bl.get(c.id) ?? 0 }))
        .filter((x) => x.o + x.b > 0)
        .sort((x, y) => y.o + y.b - (x.o + x.b));
      if (!risky.length)
        return {
          ok: true,
          changed: false,
          text: `No clients are at risk. None of the ${cl.length} clients has overdue tasks or broken proof links.`,
        };
      const lines = risky
        .slice(0, LIST)
        .map((x) => `${x.c.code} ${x.c.name} · ${x.o} overdue · ${x.b} broken ${x.b === 1 ? 'link' : 'links'}`);
      return {
        ok: true,
        changed: false,
        text: `${risky.length} of ${cl.length} clients are at risk (overdue tasks or broken proof links).\n${lines.join('\n')}${risky.length > LIST ? `\nand ${risky.length - LIST} more.` : ''}`,
        links: risky.slice(0, 3).map((x) => ({ label: `Client 360 · ${x.c.name}`, href: `/clients/${x.c.code}` })),
      };
    }

    case 'get_missing_reports': {
      const d = new Date(`${today.slice(0, 7)}-01T12:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() - 1);
      const monthDate = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      const [cl, { data: reps }] = await Promise.all([
        clients(sb),
        sb.from('client_reports').select('client_id').eq('month_date', monthDate),
      ]);
      const have = new Set((reps ?? []).map((r) => r.client_id));
      const missing = cl.filter((c) => !have.has(c.id));
      if (!missing.length) return { ok: true, changed: false, text: `Every client has a ${label} report uploaded.` };
      return {
        ok: true,
        changed: false,
        text: `${missing.length} of ${cl.length} clients have no ${label} report uploaded:\n${missing.map((c) => `${c.code} ${c.name}`).join(', ')}`,
        links: [{ label: 'Open Client reports', href: '/reports' }],
      };
    }

    case 'set_tracker_status': {
      const status = (a.status ?? '').toLowerCase();
      const value =
        status === 'done'
          ? 'Done'
          : status === 'due'
            ? 'Due'
            : status === 'na' || status === 'n/a'
              ? 'NA'
              : status === 'clear'
                ? null
                : undefined;
      if (value === undefined) return { ok: false, changed: false, text: 'Say the status: Done, Due, NA or clear. Nothing was changed.' };
      // Authority first: a member hears the refusal even before name matching.
      if (!can(user, 'tracker.setStatus')) return { ok: false, changed: false, text: pilotDenial(request) };
      const cell = await resolveCell(sb, a);
      if ('error' in cell) return cell.error as ToolOutcome;
      const res = await setTrackerStatus({ entryId: cell.entry.id, status: value });
      if (!res.ok) return { ok: false, changed: false, text: `${res.error} Nothing was changed.` };
      return {
        ok: true,
        changed: true,
        text: `Done. ${cell.client.code} ${cell.client.name} · ${cell.entry.task.title} (${cell.entry.task.code}) is now ${value ?? 'cleared'}.`,
        links: [{ label: 'Open in Tracker', href: `/tracker?client=${cell.client.code}&task=${cell.entry.task.code}` }],
      };
    }

    case 'assign_client':
    case 'unassign_client': {
      if (!can(user, 'clients.assign')) return { ok: false, changed: false, text: pilotDenial(request) };
      const [cl, pp] = await Promise.all([clients(sb, true), people(sb)]);
      const c = pickClient(cl, a.client ?? '');
      if (c.kind === 'none') return none('client', a.client ?? '');
      if (c.kind === 'many') return many('client', c.options, (x) => `${x.name} (${x.code})`);
      if (c.item.archived) return { ok: false, changed: false, text: REFUSE_ARCHIVED(c.item) };
      const p = pickPerson(pp, a.member ?? '', user);
      if (p.kind === 'none') return none('team member', a.member ?? '');
      if (p.kind === 'many') return many('team member', p.options, (x) => x.name);
      const assigned = call.name === 'assign_client';
      const res = await setAssignment({ userId: p.item.id, clientId: c.item.id, assigned });
      if (!res.ok) return { ok: false, changed: false, text: `${res.error} Nothing was changed.` };
      return {
        ok: true,
        changed: true,
        text: assigned
          ? `Done. ${c.item.name} (${c.item.code}) is assigned to ${p.item.short}.`
          : `Done. ${c.item.name} (${c.item.code}) is no longer assigned to ${p.item.short}.`,
      };
    }

    case 'add_evidence_link': {
      const url = (a.url ?? '').trim();
      if (!/^https?:\/\/\S+$/i.test(url))
        return { ok: false, changed: false, text: 'Links must start with http:// or https://. Nothing was changed.' };
      const target = (a.target ?? '').trim();
      // A member's weekly task first ("Member 5's Maplewood task", "my Maplewood task").
      if (a.member) {
        const pp = await people(sb);
        const p = pickPerson(pp, a.member, user);
        if (p.kind === 'none') return none('team member', a.member);
        if (p.kind === 'many') return many('team member', p.options, (x) => x.name);
        if (p.item.id !== user.id && user.role !== 'admin') return { ok: false, changed: false, text: pilotDenial(request) };
        const { data: mine } = await sb
          .from('member_tasks')
          .select('id, title, due_date, clients(name)')
          .eq('owner_id', p.item.id)
          .order('due_date', { ascending: false })
          .limit(200);
        const rows = (mine ?? []) as unknown as { id: string; title: string; due_date: string; clients: { name: string } | null }[];
        const r = resolveName(target, rows, (x) => [x.title, x.clients?.name ?? '', `${x.clients?.name ?? ''} ${x.title}`]);
        if (r.kind === 'one') {
          const res = await addWeeklyLink({ target: { kind: 'own', id: r.item.id }, url });
          if (!res.ok) return { ok: false, changed: false, text: `${res.error} Nothing was changed.` };
          return {
            ok: true,
            changed: true,
            text: `Done. Added the link to ${p.item.short}'s task "${r.item.title}". Cadence is checking it now.`,
          };
        }
        if (r.kind === 'many') return many('task', r.options, (x) => `${x.title} (${formatDay(x.due_date, false)})`);
        // Fall back to a Tracker cell of that client the person owns.
      }
      const cell = await resolveCell(sb, { target, client: a.client, task: a.task });
      if ('error' in cell) {
        // "Maplewood" alone: the person's current Tracker cell for that client.
        return cell.error as ToolOutcome;
      }
      const { data: owners } = await sb.from('task_owners').select('user_id').eq('task_id', cell.entry.task_id);
      const ownerIds = (owners ?? []).map((o) => o.user_id);
      if (!can(user, 'evidence.add', { kind: 'trackerEntry', clientId: cell.client.id, taskOwnerIds: ownerIds }))
        return { ok: false, changed: false, text: pilotDenial(request) };
      const res = await addWeeklyLink({ target: { kind: 'entry', id: cell.entry.id }, url });
      if (!res.ok) return { ok: false, changed: false, text: `${res.error} Nothing was changed.` };
      return {
        ok: true,
        changed: true,
        text: `Done. Added the proof link to ${cell.client.name} · ${cell.entry.task.title}. Cadence is checking it now.`,
      };
    }

    case 'add_member_task': {
      const title = (a.title ?? '').trim();
      if (!title) return { ok: false, changed: false, text: 'Say the task name. Nothing was changed.' };
      const [pp, cl] = await Promise.all([people(sb), clients(sb, true)]);
      const p = pickPerson(pp, a.member ?? 'me', user);
      if (p.kind === 'none') return none('team member', a.member ?? '');
      if (p.kind === 'many') return many('team member', p.options, (x) => x.name);
      if (!can(user, 'weekly.addTask', { memberIds: [p.item.id] })) return { ok: false, changed: false, text: pilotDenial(request) };
      let clientId: string | null = null;
      let clientName = '';
      if (a.client) {
        const c = pickClient(cl, a.client);
        if (c.kind === 'none') return none('client', a.client);
        if (c.kind === 'many') return many('client', c.options, (x) => x.name);
        if (c.item.archived) return { ok: false, changed: false, text: REFUSE_ARCHIVED(c.item) };
        clientId = c.item.id;
        clientName = c.item.name;
      }
      const due = /^\d{4}-\d{2}-\d{2}$/.test(a.due ?? '') ? (a.due as string) : sundayOf(today);
      const res = await addMemberTask({ ownerId: p.item.id, clientId, title, due });
      if (!res.ok) return { ok: false, changed: false, text: `${res.error} Nothing was changed.` };
      return {
        ok: true,
        changed: true,
        text: `Done. Added "${title}"${clientName ? ` for ${clientName}` : ''} to ${p.item.id === user.id ? 'your' : `${p.item.short}'s`} weekly table, due ${formatDay(due)}.`,
      };
    }
  }
}

function sundayOf(day: string): string {
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
  return addBusinessDays(day, dow === 0 ? 0 : 7 - dow);
}
