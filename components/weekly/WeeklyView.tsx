'use client';

import { useFreshOnShow } from '@/lib/hooks/useFreshOnShow';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { ChevronDown, Lock, Trash2 } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { StatusChip } from '@/components/ui/StatusChip';
import { StatusSelect } from '@/components/ui/StatusSelect';
import { useToast } from '@/components/ui/Toast';
import { cx } from '@/components/ui/cx';
import { PageHeader, useShell } from '@/components/shell/ShellContext';
import { TaskDrawer } from '@/components/tracker/TaskDrawer';
import { can } from '@/lib/auth/permissions';
import { setAdminApproval, setLeadApproval } from '@/lib/actions/tracker';
import { fetchEntryDetail } from '@/lib/tracker/fetchDetail';
import type { MutateCell } from '@/components/tracker/TrackerView';
import { deleteMemberTask, getAssignedProjects, loadWeeklyCounts, loadWeeklyTable, setMemberTaskApproval, updateMemberTask } from '@/lib/actions/weekly';
import type { ActionResult } from '@/lib/actions/result';
import { formatDay } from '@/lib/domain/dates';
import { STATUS_OPTIONS } from '@/lib/status';
import { channelName, getRealtimeClient } from '@/lib/supabase/client';
import type { EntryDetail } from '@/lib/tracker/detail';
import {
  carriedLabel,
  currentWeek,
  daysInMonth,
  daysLate,
  dueList,
  groupByWeek,
  isApproved,
  monthLabel,
  weekRanges,
  type WeeklyLink,
  type WeeklyRow,
  type WeeklyTable,
} from '@/lib/weekly/model';
import { AddTaskModal, type ClientOption } from './AddTaskModal';
import { AssignedProjectsPanel } from './AssignedProjectsPanel';
import { EvidenceCell } from './EvidenceCell';

export interface WeeklyTabMember {
  id: string;
  short: string;
  color: string | null;
  isAdmin: boolean;
}

/** Tab counts by month, kept while you move between tabs. */
const countCache = new Map<string, Record<string, number>>();

export interface WeeklyTabInfo {
  label: string;
  slug: string;
  members: WeeklyTabMember[];
  /** Rows this month, or null when not loaded. */
  count: number | null;
}

interface WeeklyViewProps {
  tabs: WeeklyTabInfo[];
  showTabs: boolean;
  current: WeeklyTabInfo;
  month: string;
  months: string[];
  initial: WeeklyTable;
  clients: ClientOption[];
  assignedByMember: Record<string, string[]>;
}

type Week = 1 | 2 | 3 | 4;

/** Weekly tables (spec 3.3): one table per person, weeks 1 to 4, proof links and the two-step approval. */
export function WeeklyView({ tabs, showTabs, current, month, months, initial, clients, assignedByMember }: WeeklyViewProps) {
  const router = useRouter();
  useFreshOnShow(() => router.refresh(), { onMount: false });
  const { actor, user, setTaskDrawerOpen } = useShell();
  const { toast } = useToast();
  const [table, setTable] = useState(initial);
  /** A task just added here: highlighted and scrolled to once it arrives (QA item 17). */
  const [fresh, setFresh] = useState<string | null>(null);
  useEffect(() => {
    if (!fresh) return;
    const el = document.querySelector(`[data-task="${fresh}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'nearest' });
    const t = window.setTimeout(() => setFresh(null), 2400);
    return () => window.clearTimeout(t);
  }, [fresh, table]);
  const [assigned, setAssigned] = useState(assignedByMember);
  const [, startTransition] = useTransition();
  const memberIds = useMemo(() => current.members.map((m) => m.id), [current]);
  const adminTable = current.members.every((m) => m.isAdmin);
  const shared = current.members.length > 1;
  const own = memberIds.includes(user.id);
  const isAdmin = actor.role === 'admin';
  const week = currentWeek(table.today, month);
  const [open, setOpen] = useState<Record<Week, boolean>>(() =>
    week ? { 1: week === 1, 2: week === 2, 3: week === 3, 4: week === 4 } : { 1: true, 2: true, 3: true, 4: true },
  );
  const [projectsFor, setProjectsFor] = useState<{ id: string; short: string } | null>(null);
  const [adding, setAdding] = useState(false);

  // ---- data reload (after actions and on realtime events) ----
  const reloadTimer = useRef<number | null>(null);
  const reload = useCallback(() => {
    void loadWeeklyTable({ memberIds, month }).then((res) => {
      if (res.ok) setTable(res.data);
    });
  }, [memberIds, month]);
  const reloadSoon = useCallback(() => {
    if (reloadTimer.current) window.clearTimeout(reloadTimer.current);
    reloadTimer.current = window.setTimeout(reload, 500);
  }, [reload]);

  // ---- task drawer ----
  const [selected, setSelected] = useState<{ clientId: string; taskId: string } | null>(null);
  const selectedRef = useRef(selected);
  const [detail, setDetail] = useState<EntryDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Drawer saves bump this; a fetch that started before the newest save is dropped.
  const drawerSeq = useRef(0);
  const fetchDetail = useCallback(async (clientId: string, taskId: string) => {
    const startSeq = drawerSeq.current;
    const res = await fetchEntryDetail(clientId, taskId);
    const sel = selectedRef.current;
    if (!sel || sel.clientId !== clientId || sel.taskId !== taskId || drawerSeq.current !== startSeq) return;
    if (res.ok) {
      setDetail(res.data);
      setDetailError(null);
    } else setDetailError(res.error);
    setLoadingDetail(false);
  }, []);

  const openEntry = useCallback(
    (clientId: string, taskId: string) => {
      const next = { clientId, taskId };
      selectedRef.current = next;
      setSelected(next);
      setDetail(null);
      setDetailError(null);
      setLoadingDetail(true);
      void fetchDetail(clientId, taskId);
    },
    [fetchDetail],
  );
  const closeDrawer = useCallback(() => {
    selectedRef.current = null;
    setSelected(null);
  }, []);
  const mutateDrawer = useCallback<MutateCell>(
    async (fn, optimistic) => {
      const my = ++drawerSeq.current;
      if (optimistic) setDetail((d) => (d ? optimistic(d) : d));
      let res: ActionResult<EntryDetail>;
      try {
        res = await fn();
      } catch {
        res = { ok: false, error: 'Could not reach the server. Check your connection and try again.' };
      }
      const latest = drawerSeq.current === my;
      if (latest) {
        if (res.ok) setDetail(res.data);
        else {
          const sel = selectedRef.current;
          if (sel) void fetchDetail(sel.clientId, sel.taskId);
        }
      }
      // The weekly rows (status, proof links) follow the drawer at once.
      reloadSoon();
      return { ...res, latest };
    },
    [fetchDetail, reloadSoon],
  );
  useEffect(() => setTaskDrawerOpen(selected !== null), [selected, setTaskDrawerOpen]);
  useEffect(() => () => setTaskDrawerOpen(false), [setTaskDrawerOpen]);

  // ---- realtime ----
  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    const onChange = () => {
      reloadSoon();
      const sel = selectedRef.current;
      if (sel) void fetchDetail(sel.clientId, sel.taskId);
    };
    void getRealtimeClient().then((supabase) => {
      if (!supabase || cancelled) return;
      const channel = supabase
        .channel(channelName('weekly'))
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'tracker_entries' }, onChange)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'evidence_links' }, onChange)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'member_tasks' }, onChange)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'client_assignments' }, onChange)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'tasks_master' }, onChange)
        .subscribe();
      cleanup = () => void supabase.removeChannel(channel);
    });
    return () => {
      cancelled = true;
      if (reloadTimer.current) window.clearTimeout(reloadTimer.current);
      cleanup?.();
    };
  }, [reloadSoon, fetchDetail]);

  // ---- rows ----
  const rows: WeeklyRow[] = useMemo(() => [...table.entries, ...table.own], [table]);
  // Counts for the other tabs load after the table shows (QA round 2, item 8).
  const [counts, setCounts] = useState<Record<string, number>>(() => countCache.get(month) ?? {});
  useEffect(() => {
    if (!showTabs) return;
    let cancelled = false;
    const others = tabs.filter((t) => t.slug !== current.slug);
    void loadWeeklyCounts({ month, groups: others.map((t) => ({ slug: t.slug, memberIds: t.members.map((m) => m.id) })) }).then((res) => {
      if (cancelled || !res.ok) return;
      countCache.set(month, { ...countCache.get(month), ...res.data });
      setCounts((c) => ({ ...c, ...res.data }));
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, current.slug, showTabs]);
  const byWeek = useMemo(() => groupByWeek(rows, month), [rows, month]);
  const due = useMemo(() => dueList(rows, table.today), [rows, table.today]);
  const ranges = weekRanges(month);
  const lastDay = `${month.slice(0, 8)}${String(daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)))).padStart(2, '0')}`;

  function run<T>(fn: () => Promise<ActionResult<T>>, success?: string) {
    startTransition(async () => {
      const res = await fn();
      if (!res.ok) {
        toast(res.error, { tone: 'error', duration: 6000 });
        reload();
        return;
      }
      if (success) toast(success);
      reload();
    });
  }

  // ---- add-task options ----
  const owners = useMemo(
    () => current.members.filter((m) => can(actor, 'weekly.addTask', { memberIds: [m.id] })).map((m) => ({ id: m.id, short: m.short })),
    [actor, current],
  );
  const clientsFor = useCallback(
    (ownerId: string) => (isAdmin ? clients : clients.filter((c) => (assigned[ownerId] ?? []).includes(c.id))),
    [isAdmin, clients, assigned],
  );
  const defaultDue = week ? table.today : month;

  const title = `${current.label} · ${monthLabel(month)}`;
  const subtitle = adminTable
    ? `${rows.length} tasks this month · ${current.label}'s own table`
    : `${rows.length} tasks this month · Approved by Admin only after a lead approves`;
  const ncol = adminTable ? 6 : 7;

  function renderRow(r: WeeklyRow, inDueList = false) {
    const late = daysLate(r, table.today);
    if (r.kind === 'entry') {
      const resource = { clientId: r.clientId, taskOwnerIds: r.ownerIds };
      const canLead = can(actor, 'tracker.setLeadApproval', resource);
      const canAdmin = can(actor, 'tracker.setAdminApproval');
      const carried = carriedLabel(r);
      return (
        <tr key={`${inDueList ? 'd' : 'w'}-${r.id}`}>
          <td>
            {formatDay(r.due, false)}
            {late > 0 && r.status !== 'NA' ? <span className="late">{late}d late</span> : null}
          </td>
          <td className="font-semibold">
            {r.clientName}
            <div className="text-[11px] font-normal text-muted">{r.clientCode}</div>
          </td>
          <td>
            <button type="button" className="wtask" onClick={() => openEntry(r.clientId, r.taskId)}>
              {r.title}
            </button>
            {carried ? <span className="carry">{carried}</span> : null}
            <div className="text-[11px] text-muted">
              {r.taskCode}
              {shared ? ` · ${r.owner}` : ''}
            </div>
          </td>
          <td>
            <EvidenceCell
              target={{ kind: 'entry', id: r.id }}
              links={r.links}
              canAdd={can(actor, 'evidence.add', { kind: 'trackerEntry', ...resource })}
              canRemove={(l: WeeklyLink) =>
                can(actor, 'evidence.remove', { addedBy: l.addedBy, target: { kind: 'trackerEntry', ...resource } })
              }
              onChanged={reload}
            />
          </td>
          <td>
            <StatusChip value={r.status} />
          </td>
          {adminTable ? null : (
            <td>
              {r.skipsLead ? (
                <span className="text-[11px] text-muted">Not needed</span>
              ) : canLead ? (
                <StatusSelect
                  label={`Lead approval for ${r.title}, ${r.clientName}`}
                  value={r.lead}
                  options={STATUS_OPTIONS.lead}
                  onChange={(v) =>
                    run(() => setLeadApproval({ entryId: r.id, value: v as 'Pending' | 'Approved' | 'Redo' | null }), 'Lead approval saved')
                  }
                />
              ) : (
                <StatusChip value={r.lead} />
              )}
            </td>
          )}
          <td>
            {canAdmin ? (
              <StatusSelect
                label={`Admin approval for ${r.title}, ${r.clientName}`}
                value={r.admin}
                options={STATUS_OPTIONS.admin}
                onChange={(v) => {
                  if (v === 'Approved' && !r.skipsLead && r.lead !== 'Approved') {
                    toast('A lead has to approve first', { tone: 'error' });
                    return;
                  }
                  run(
                    () => setAdminApproval({ entryId: r.id, value: v as 'Approved' | 'Redo' | null }),
                    v === 'Approved' ? 'Approved · marked Done in the Tracker' : 'Saved',
                  );
                }}
              />
            ) : (
              <StatusChip value={r.admin} />
            )}
          </td>
        </tr>
      );
    }

    const resource = { ownerId: r.ownerId, clientId: r.clientId };
    const canEdit = can(actor, 'weekly.editMemberTask', resource);
    const canLead = can(actor, 'weekly.setLeadApproval', resource);
    const canAdmin = can(actor, 'weekly.setAdminApproval', resource);
    return (
      <tr key={`${inDueList ? 'd' : 'w'}-${r.id}`} className={cx('own', fresh === r.id && 'fresh')} data-task={inDueList ? undefined : r.id}>
        <td>
          {canEdit ? (
            <input
              type="date"
              className="cellin wdate"
              defaultValue={r.due}
              aria-label={`Deadline for ${r.title}`}
              onBlur={(e) => {
                if (e.target.value && e.target.value !== r.due)
                  run(() => updateMemberTask({ id: r.id, due: e.target.value }), 'Deadline saved');
              }}
            />
          ) : (
            formatDay(r.due, false)
          )}
          {late > 0 ? <span className="late">{late}d late</span> : null}
        </td>
        <td className="font-semibold">
          {r.clientName ?? <span className="font-normal text-muted">No client</span>}
          {r.clientCode ? <div className="text-[11px] font-normal text-muted">{r.clientCode}</div> : null}
        </td>
        <td>
          <div className="flex items-center gap-1">
            {canEdit ? (
              <input
                className="cellin"
                defaultValue={r.title}
                maxLength={200}
                aria-label="Task name"
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v && v !== r.title) run(() => updateMemberTask({ id: r.id, title: v }), 'Task renamed');
                  else e.target.value = r.title;
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
              />
            ) : (
              <span>{r.title}</span>
            )}
            {canEdit ? (
              <button
                type="button"
                className="rmrow"
                aria-label={`Delete task ${r.title}`}
                title="Delete task"
                onClick={() => {
                  if (window.confirm(`Delete "${r.title}" from this table?`)) run(() => deleteMemberTask({ id: r.id }), 'Task deleted');
                }}
              >
                <Trash2 size={13} aria-hidden="true" />
              </button>
            ) : null}
          </div>
          <span className="carry">own task</span>
          {shared ? <span className="ml-1 text-[11px] text-muted">{r.ownerShort}</span> : null}
        </td>
        <td>
          <EvidenceCell
            target={{ kind: 'own', id: r.id }}
            links={r.links}
            canAdd={can(actor, 'evidence.add', { kind: 'memberTask', ...resource })}
            canRemove={(l: WeeklyLink) =>
              can(actor, 'evidence.remove', { addedBy: l.addedBy, target: { kind: 'memberTask', ...resource } })
            }
            onChanged={reload}
          />
        </td>
        <td>
          <StatusChip value={isApproved(r) ? 'Done' : 'Due'} />
        </td>
        {adminTable ? null : (
          <td>
            {r.ownerIsAdmin ? (
              <span className="text-[11px] text-muted">Not needed</span>
            ) : canLead ? (
              <StatusSelect
                label={`Lead approval for ${r.title}`}
                value={r.lead}
                options={STATUS_OPTIONS.lead}
                onChange={(v) =>
                  run(
                    () => setMemberTaskApproval({ id: r.id, which: 'lead', value: v as 'Pending' | 'Approved' | 'Redo' | null }),
                    'Lead approval saved',
                  )
                }
              />
            ) : (
              <StatusChip value={r.lead} />
            )}
          </td>
        )}
        <td>
          {canAdmin ? (
            <StatusSelect
              label={`Admin approval for ${r.title}`}
              value={r.admin}
              options={STATUS_OPTIONS.admin}
              onChange={(v) => {
                if (v === 'Approved' && !r.ownerIsAdmin && r.lead !== 'Approved') {
                  toast('A lead has to approve first', { tone: 'error' });
                  return;
                }
                run(() => setMemberTaskApproval({ id: r.id, which: 'admin', value: v as 'Approved' | 'Redo' | null }), 'Saved');
              }}
            />
          ) : (
            <StatusChip value={r.admin} />
          )}
        </td>
      </tr>
    );
  }

  const thead = (
    <thead>
      <tr>
        <th scope="col" style={{ width: 84 }}>
          Deadline
        </th>
        <th scope="col" style={{ width: 160 }}>
          Client
        </th>
        <th scope="col" style={{ width: 240 }}>
          Task
        </th>
        <th scope="col">Evidence links (one or many)</th>
        <th scope="col" style={{ width: 84 }}>
          Tracker
        </th>
        {adminTable ? null : (
          <th scope="col" style={{ width: 132 }}>
            Lead
          </th>
        )}
        <th scope="col" style={{ width: 112 }}>
          Admin
        </th>
      </tr>
    </thead>
  );

  return (
    <>
      <PageHeader
        title={own && !showTabs ? 'My weekly table' : 'Weekly tables'}
        subtitle={
          own && !isAdmin
            ? `Signed in as ${user.shortName} · you can add your own tasks and proof links · approvals are view only`
            : 'One table per person · add as many proof links as needed per task'
        }
      />
      <div className="page-head">
        <div>
          <h2 className="page-title">{title}</h2>
          <p className="page-sub">{subtitle}</p>
        </div>
        <div className="flex-1" />
        <div className="flex flex-wrap items-center gap-2">
          {current.members
            .filter((m) => !m.isAdmin)
            .map((m) => (
              <Button key={m.id} variant="quiet" onClick={() => setProjectsFor({ id: m.id, short: m.short })}>
                {shared ? `${m.short}: ` : ''}Assigned projects ({(assigned[m.id] ?? []).length})
              </Button>
            ))}
          <label className="fsel">
            Month
            <select
              value={month.slice(0, 7)}
              aria-label="Month"
              onChange={(e) => router.push(`/weekly/${current.slug}?m=${e.target.value}`)}
            >
              {months.map((m) => (
                <option key={m} value={m.slice(0, 7)}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
            <ChevronDown size={11} strokeWidth={2.4} aria-hidden="true" />
          </label>
          {owners.length > 0 ? (
            <Button variant="primary" onClick={() => setAdding(true)}>
              {isAdmin ? '+ Add task' : '+ Add my task'}
            </Button>
          ) : null}
        </div>
      </div>

      {showTabs ? (
        <nav className="mtabs" aria-label="Weekly tables">
          {tabs.map((t) => (
            <Link
              key={t.slug}
              href={`/weekly/${t.slug}${month.slice(0, 7) === table.today.slice(0, 7) ? '' : `?m=${month.slice(0, 7)}`}`}
              className="mtab"
              aria-selected={t.slug === current.slug}
              aria-current={t.slug === current.slug ? 'page' : undefined}
            >
              <span className="inline-flex items-center gap-1.5">
                <Avatar name={t.members[0]?.short ?? t.label} color={t.members[0]?.color} size="sm" />
                {t.label}
                {(t.slug === current.slug ? t.count : (counts[t.slug] ?? null)) !== null ? (
                  <span className="c">{t.slug === current.slug ? t.count : counts[t.slug]}</span>
                ) : null}
              </span>
            </Link>
          ))}
        </nav>
      ) : null}

      {own && !isAdmin ? (
        <div className="info mb-3">
          <Lock size={14} aria-hidden="true" />
          <span>
            You see only <b>your</b> table. You can add tasks and proof links. Status and approval columns are locked to leads and Admin.
          </span>
        </div>
      ) : null}

      {ranges.map((w) => {
        const rs = byWeek[w.week];
        const approved = rs.filter(isApproved).length;
        const isOpen = open[w.week];
        return (
          <section key={w.week} className="week">
            <button
              type="button"
              className={cx('wk-h', !isOpen && 'closed')}
              aria-expanded={isOpen}
              onClick={() => setOpen((o) => ({ ...o, [w.week]: !o[w.week] }))}
            >
              <b>Week {w.week}</b>
              <span className="m">
                {w.label} · {rs.length} {rs.length === 1 ? 'task' : 'tasks'} · {approved} approved
              </span>
              <span className="flex-1" />
              {week === w.week ? <span className="tagx">This week</span> : null}
              <ChevronDown size={14} aria-hidden="true" className={cx('wk-chev', isOpen && 'open')} />
            </button>
            {isOpen ? (
              <div className="tbl-wrap">
                <table className="tbl">
                  {thead}
                  <tbody>
                    {rs.length ? (
                      rs.map((r) => renderRow(r))
                    ) : (
                      <tr>
                        <td colSpan={ncol} className="text-muted">
                          Nothing due this week
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
        );
      })}

      <section className="week">
        <div className="wk-h static">
          <b>Due list</b>
          <span className="m">Past the deadline and not approved yet · moves into the next week on the weekend</span>
        </div>
        <div className="tbl-wrap">
          <table className="tbl">
            {thead}
            <tbody>
              {due.length ? (
                due.map((r) => renderRow(r, true))
              ) : (
                <tr>
                  <td colSpan={ncol} className="text-muted">
                    Nothing overdue
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <AssignedProjectsPanel
        member={projectsFor}
        onClose={() => setProjectsFor(null)}
        onChanged={() => {
          const id = projectsFor?.id;
          if (id) void refreshAssignments(id, setAssigned);
          reloadSoon();
        }}
      />
      <AddTaskModal
        open={adding}
        onClose={() => setAdding(false)}
        onAdded={(id) => {
          setFresh(id);
          reload();
        }}
        owners={owners}
        clientsFor={clientsFor}
        defaultDue={defaultDue}
        min={month}
        max={lastDay}
      />
      <TaskDrawer
        open={selected !== null}
        detail={detail}
        loading={loadingDetail}
        error={detailError}
        onClose={closeDrawer}
        onMutate={mutateDrawer}
      />
    </>
  );
}

async function refreshAssignments(userId: string, set: (fn: (a: Record<string, string[]>) => Record<string, string[]>) => void) {
  const res = await getAssignedProjects({ userId });
  if (res.ok) set((a) => ({ ...a, [userId]: res.data.filter((p) => p.assigned).map((p) => p.id) }));
}
