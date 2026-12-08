'use client';

import { normalizeServices } from '@/lib/clients/services';
import { ServicesPicker } from '@/components/clients/ServicesPicker';
import { useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { Archive, Link2, UserX, X } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { IconButton } from '@/components/ui/IconButton';
import { Modal } from '@/components/ui/Modal';
import { Segmented } from '@/components/ui/Segmented';
import { Tabs } from '@/components/ui/Tabs';
import { Toggle } from '@/components/ui/Toggle';
import { useToast } from '@/components/ui/Toast';
import { AssignedProjectsPanel } from '@/components/weekly/AssignedProjectsPanel';
import type { ActionResult } from '@/lib/actions/result';
import {
  addTeamMember,
  archiveClient,
  archiveTask,
  insertClient,
  insertPhase,
  insertTaskBelow,
  reorderRows,
  setMemberActive,
  updateClientField,
  updateMemberField,
  updateTaskField,
  type IntegrationSummary,
} from '@/lib/actions/manage';
import { setAssignment, reassignClient } from '@/lib/actions/weekly';
import { copyText } from '@/lib/clipboard';
import { todayIst } from '@/lib/domain/dates';
import { portalLink } from '@/lib/portal/link';
import { isStaffEmail, STAFF_PORTAL_EMAIL_ERROR } from '@/lib/portal/staffEmail';
import { plural } from '@/lib/format';
import { useSerialMutations } from '@/lib/hooks/useSerialMutations';
import { LIMITS, sameName, splitOwners, type ManageClient, type ManageMember, type ManagePhase, type ManageTask } from '@/lib/manage/types';
import { parseWhen, WHEN_FORMS } from '@/lib/manage/when';
import { channelName, getRealtimeClient } from '@/lib/supabase/client';
import { CLIENT_TYPES } from '@/lib/weekly/model';
import { IntegrationCards } from './IntegrationCards';
import { PasswordCell } from './PasswordCell';
import { SortableBody, SortableRow } from './SortableRows';

export type { ManageClient, ManageMember, ManagePhase, ManageTask } from '@/lib/manage/types';

type Tab = 'clients' | 'tasks' | 'team';
type Row = { id: string };

interface ManageViewProps {
  tab: Tab;
  clients: ManageClient[];
  archivedClients: ManageClient[];
  tasks: ManageTask[];
  archivedTasks: ManageTask[];
  phases: ManagePhase[];
  team: ManageMember[];
  inactiveTeam: ManageMember[];
  assignments: Array<{ clientId: string; userId: string }>;
  integrations: IntegrationSummary[];
}

type Confirm =
  | { kind: 'client'; row: ManageClient }
  | { kind: 'task'; row: ManageTask }
  | { kind: 'member'; row: ManageMember };

const ZW = '\u200b';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Manage (spec 3.9): Clients, Tasks and Team, every cell editable in place,
 * drag to reorder, "+" to insert. QA round 1: rows appear as soon as the
 * server answers (no reload), each cell saves through a per-field queue so
 * quick edits land in order, a rejected value reverts with the reason under
 * the cell, and archive or deactivate asks first and can be undone.
 */
export function ManageView(props: ManageViewProps) {
  const router = useRouter();
  const { toast } = useToast();
  const serial = useSerialMutations();
  const [tab, setTab] = useState<Tab>(props.tab);
  const [clients, setClients] = useState(props.clients);
  const [archivedClients, setArchivedClients] = useState(props.archivedClients);
  const [tasks, setTasks] = useState(props.tasks);
  const [archivedTasks, setArchivedTasks] = useState(props.archivedTasks);
  const [phases, setPhases] = useState(props.phases);
  const [team, setTeam] = useState(props.team);
  const staffEmails = useMemo(() => [...team, ...props.inactiveTeam].map((m) => m.email), [team, props.inactiveTeam]);
  const [inactiveTeam, setInactiveTeam] = useState(props.inactiveTeam);
  const [assignments, setAssignments] = useState(props.assignments);
  const [phaseSeq, setPhaseSeq] = useState(props.phases[0]?.seq ?? 1);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [projectsFor, setProjectsFor] = useState<{ id: string; short: string } | null>(null);
  const [clientModal, setClientModal] = useState<{ afterId: string | null } | null>(null);
  /** What was typed, kept when an Add client is refused so nothing has to be typed again. */
  const [clientDraft, setClientDraft] = useState<{ name: string; onboarding: string; type: (typeof CLIENT_TYPES)[number]; services?: string[] } | null>(null);
  const [memberModal, setMemberModal] = useState<{ afterId: string | null } | null>(null);
  const [memberDraft, setMemberDraft] = useState<{ name: string; function: string; email: string } | null>(null);
  const [phaseModal, setPhaseModal] = useState(false);
  /** What was typed, kept when a phase save is refused so nothing has to be typed again. */
  const [phaseDraft, setPhaseDraft] = useState<{ phaseCode: string; phaseName: string; title: string; ownerLabel: string } | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [adding, setAdding] = useState(false);
  const [revs, setRevs] = useState<Record<string, number>>({});
  const [cellErrors, setCellErrors] = useState<Record<string, string>>({});

  // Last values the server confirmed, per row: a rejected edit reverts to these.
  const confirmed = useRef(new Map<string, Row>());
  const remember = useCallback((rows: Row[]) => {
    for (const r of rows) confirmed.current.set(r.id, r);
  }, []);

  // Server data (after a Realtime refresh) replaces local rows, unless one of our own saves is still running.
  const { isPending } = serial;
  const busy = useCallback(() => isPending(''), [isPending]);
  useEffect(() => {
    remember([...props.clients, ...props.archivedClients]);
    if (!busy()) {
      setClients(props.clients);
      setArchivedClients(props.archivedClients);
    }
  }, [props.clients, props.archivedClients, remember, busy]);
  useEffect(() => {
    remember([...props.tasks, ...props.archivedTasks]);
    if (!busy()) {
      setTasks(props.tasks);
      setArchivedTasks(props.archivedTasks);
      setPhases(props.phases);
    }
  }, [props.tasks, props.archivedTasks, props.phases, remember, busy]);
  useEffect(() => {
    remember([...props.team, ...props.inactiveTeam]);
    if (!busy()) {
      setTeam(props.team);
      setInactiveTeam(props.inactiveTeam);
    }
  }, [props.team, props.inactiveTeam, remember, busy]);
  useEffect(() => setAssignments(props.assignments), [props.assignments]);

  // Other people's changes arrive by Realtime; the server re-renders the lists.
  const refreshTimer = useRef<number | null>(null);
  const refreshSoon = useCallback(() => {
    if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
    refreshTimer.current = window.setTimeout(() => router.refresh(), 900);
  }, [router]);
  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    void getRealtimeClient().then((supabase) => {
      if (!supabase || cancelled) return;
      const ch = supabase.channel(channelName('manage'));
      for (const table of ['clients', 'tasks_master', 'users_profile', 'client_assignments']) {
        ch.on('postgres_changes', { event: '*', schema: 'public', table }, refreshSoon);
      }
      ch.subscribe();
      cleanup = () => void supabase.removeChannel(ch);
    });
    return () => {
      cancelled = true;
      if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
      cleanup?.();
    };
  }, [refreshSoon]);

  // Focus the first field of a row just inserted.
  useEffect(() => {
    if (!focusId) return;
    const el = document.querySelector<HTMLInputElement>(`tr[data-row="${focusId}"] input.cellin`);
    if (el) {
      el.focus();
      el.select();
      setFocusId(null);
    }
  }, [focusId, clients, tasks, team]);

  const setCellError = useCallback((key: string, msg: string | null) => {
    setCellErrors((all) => {
      if (!msg && !(key in all)) return all;
      const next = { ...all };
      // The same message again must open the popover again: alternate a trailing zero-width mark so the value changes (CellError strips it).
      if (msg) next[key] = all[key] === msg ? `${msg}${ZW}` : all[key] === `${msg}${ZW}` ? msg : msg;
      else delete next[key];
      return next;
    });
  }, []);

  /**
   * One cell edit: show it at once, save it through the per-field queue, then
   * take the stored row (fields with a newer save still running keep their
   * local value). On rejection the field goes back to the stored value and
   * the reason shows under the cell and in a toast.
   */
  async function mutateRow<R extends Row>(opts: {
    kind: 'client' | 'task' | 'member';
    row: R;
    field: keyof R & string;
    patch: Partial<R>;
    setRows: Dispatch<SetStateAction<R[]>>;
    call: () => Promise<ActionResult<R>>;
    success?: (saved: R) => string;
  }) {
    const { kind, row, field, patch, setRows, call } = opts;
    const key = `${kind}:${row.id}:${field}`;
    setRows((rs) => rs.map((x) => (x.id === row.id ? { ...x, ...patch } : x)));
    setCellError(key, null);
    const out = await serial.run(key, call);
    if (out.kind === 'superseded') return;
    if (out.kind === 'ok') {
      remember([out.data]);
      setRows((rs) =>
        rs.map((x) => {
          if (x.id !== row.id) return x;
          const merged = { ...x };
          for (const k of Object.keys(out.data) as Array<keyof R & string>) {
            if (!serial.isPending(`${kind}:${row.id}:${k}`)) merged[k] = out.data[k];
          }
          return merged;
        }),
      );
      if (opts.success) toast(opts.success(out.data));
      return;
    }
    const truth = confirmed.current.get(row.id) as R | undefined;
    if (truth) {
      setRows((rs) =>
        rs.map((x) => {
          if (x.id !== row.id) return x;
          const back = { ...x };
          for (const k of Object.keys(patch) as Array<keyof R>) back[k] = truth[k];
          return back;
        }),
      );
    }
    setRevs((r) => ({ ...r, [row.id]: (r[row.id] ?? 0) + 1 }));
    const msg = out.fieldErrors ? (Object.values(out.fieldErrors)[0] ?? out.error) : out.error;
    setCellError(key, msg);
    toast(msg, { tone: 'error', duration: 6000 });
  }

  /** A value rejected before it reaches the server: revert the cell and say why. */
  function rejectLocally(kind: string, id: string, field: string, msg: string) {
    setRevs((r) => ({ ...r, [id]: (r[id] ?? 0) + 1 }));
    setCellError(`${kind}:${id}:${field}`, msg);
  }

  const errOf = (kind: string, id: string, field: string) => cellErrors[`${kind}:${id}:${field}`];
  const revOf = (id: string) => revs[id] ?? 0;

  // ---------------------------------------------------------------- clients
  const assignedTo = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const a of assignments) m.set(a.clientId, [...(m.get(a.clientId) ?? []), a.userId]);
    return m;
  }, [assignments]);
  const projectsOf = useCallback((userId: string) => assignments.filter((a) => a.userId === userId).map((a) => a.clientId), [assignments]);
  const clientLabel = (c: ManageClient) => `${c.code} ${c.name}`;

  const CLIENT_DB = {
    name: 'name',
    type: 'client_type',
    newOld: 'status_new_old',
    onboarding: 'onboarding_date',
    portalEmail: 'portal_email',
  } as const;

  function editClient(c: ManageClient, field: keyof typeof CLIENT_DB, raw: string) {
    const value = raw.trim();
    if (c[field] === value) return;
    if (field === 'name') {
      if (!value) return rejectLocally('client', c.id, field, 'Name the client.');
      const twin = clients.find((x) => x.id !== c.id && sameName(x.name, value));
      if (twin) return rejectLocally('client', c.id, field, `${twin.code} is already called ${twin.name}.`);
    }
    if (field === 'portalEmail' && value && !EMAIL_RE.test(value)) {
      return rejectLocally('client', c.id, field, 'Enter a valid email address.');
    }
    if (field === 'portalEmail' && isStaffEmail(value, staffEmails)) {
      return rejectLocally('client', c.id, field, STAFF_PORTAL_EMAIL_ERROR);
    }
    void mutateRow({
      kind: 'client',
      row: c,
      field,
      patch: { [field]: value } as Partial<ManageClient>,
      setRows: setClients,
      call: () => updateClientField({ id: c.id, field: CLIENT_DB[field], value } as Parameters<typeof updateClientField>[0]),
      success: (saved) =>
        field === 'onboarding' ? `${clientLabel(saved)} saved · dates recomputed in the Tracker` : `${clientLabel(saved)} saved`,
    });
  }

  function setServices(c: ManageClient, next: string[]) {
    void mutateRow({
      kind: 'client',
      row: c,
      field: 'services',
      patch: { services: next },
      setRows: setClients,
      call: () => updateClientField({ id: c.id, field: 'services', value: next } as Parameters<typeof updateClientField>[0]),
      success: (saved) => `${clientLabel(saved)} services saved`,
    });
  }

  function placeAfter<R extends Row>(rows: R[], afterId: string | null, row: R): R[] {
    const i = afterId ? rows.findIndex((r) => r.id === afterId) : -1;
    return i < 0 ? [...rows, row] : [...rows.slice(0, i + 1), row, ...rows.slice(i + 1)];
  }

  async function toggleAssign(userId: string, clientId: string, on: boolean) {
    setAssignments((as) => (on ? [...as, { clientId, userId }] : as.filter((a) => !(a.clientId === clientId && a.userId === userId))));
    const who = team.find((m) => m.id === userId)?.name ?? 'Member';
    const c = clients.find((x) => x.id === clientId)?.name ?? 'Client';
    const out = await serial.run(`assign:${clientId}:${userId}`, () => setAssignment({ userId, clientId, assigned: on }));
    if (out.kind === 'superseded') return;
    if (out.kind === 'error') {
      setAssignments((as) => (on ? as.filter((a) => !(a.clientId === clientId && a.userId === userId)) : [...as, { clientId, userId }]));
      toast(out.error, { tone: 'error', duration: 6000 });
      return;
    }
    if (on) toast(`${c} assigned to ${who}`);
    else toast(`${c} removed from ${who}`, { action: { label: 'Undo', onClick: () => void toggleAssign(userId, clientId, true) }, duration: 8000 });
  }

  /** Other clients that use the same portal email (one email can open only one portal). */
  function sharedEmail(c: ManageClient): string {
    const e = c.portalEmail.trim().toLowerCase();
    if (!e) return '';
    return clients
      .filter((x) => x.id !== c.id && x.portalEmail.trim().toLowerCase() === e)
      .map((x) => x.code)
      .join(', ');
  }

  async function moveClient(clientId: string, fromId: string, toId: string) {
    const swap = (as: typeof assignments, a: string, b: string) => [
      ...as.filter((x) => !(x.clientId === clientId && (x.userId === a || x.userId === b))),
      { clientId, userId: b },
    ];
    setAssignments((as) => swap(as, fromId, toId));
    const from = team.find((m) => m.id === fromId)?.name ?? 'Member';
    const to = team.find((m) => m.id === toId)?.name ?? 'Member';
    const c = clients.find((x) => x.id === clientId)?.name ?? 'Client';
    const res = await reassignClient({ clientId, fromId, toId });
    if (!res.ok) {
      setAssignments((as) => [...as.filter((x) => !(x.clientId === clientId && x.userId === toId)), { clientId, userId: fromId }]);
      toast(res.error, { tone: 'error', duration: 6000 });
      return;
    }
    toast(`${c} moved from ${from} to ${to}`, { action: { label: 'Undo', onClick: () => void moveClient(clientId, toId, fromId) }, duration: 8000 });
    refreshSoon();
  }

  // ---------------------------------------------------------------- tasks
  const phaseTasks = useMemo(() => tasks.filter((t) => t.phaseSeq === phaseSeq), [tasks, phaseSeq]);
  useEffect(() => {
    if (phases.length && !phases.some((p) => p.seq === phaseSeq)) setPhaseSeq(phases[0]!.seq);
  }, [phases, phaseSeq]);
  const ownerChoices = useMemo(() => team.map((m) => m.short), [team]);

  function editTask(t: ManageTask, field: 'title' | 'owner' | 'when' | 'start' | 'end' | 'visible' | 'phaseSeq', value: string | number | boolean) {
    if (t[field] === value) return;
    if (field === 'title' && !String(value).trim()) return rejectLocally('task', t.id, field, 'Name the task.');
    if (field === 'start' || field === 'end') {
      // The When label is rewritten from the new days, so an old complaint about it no longer applies.
      setCellError(`task:${t.id}:when`, null);
      const n = Number(value);
      if (!Number.isInteger(n) || n < 0) return rejectLocally('task', t.id, field, 'Use a whole number of days, 0 or more.');
      const start = field === 'start' ? n : t.start;
      const end = field === 'end' ? n : t.end;
      if (end < start) return rejectLocally('task', t.id, field, `End day (${end}) must be on or after the start day (${start}).`);
    }
    let whenWindow: { start: number; end: number } | null = null;
    if (field === 'when') {
      whenWindow = parseWhen(String(value));
      if (!whenWindow) return rejectLocally('task', t.id, field, `Use ${WHEN_FORMS}.`);
    }
    const input =
      field === 'title'
        ? { id: t.id, field: 'title' as const, value: String(value).trim() }
        : field === 'owner'
          ? { id: t.id, field: 'owner_label' as const, value: String(value) }
          : field === 'when'
            ? { id: t.id, field: 'when_rule' as const, value: String(value) }
            : field === 'visible'
              ? { id: t.id, field: 'client_visible' as const, value: Boolean(value) }
              : field === 'phaseSeq'
                ? { id: t.id, field: 'phase_seq' as const, value: Number(value) }
                : { id: t.id, field: field === 'start' ? ('offset_days' as const) : ('offset_end_days' as const), value: Number(value) };
    void mutateRow({
      kind: 'task',
      row: t,
      field,
      patch: (whenWindow ? { when: String(value), start: whenWindow.start, end: whenWindow.end } : { [field]: value }) as Partial<ManageTask>,
      setRows: setTasks,
      call: () => updateTaskField(input),
      success: (saved) =>
        field === 'phaseSeq'
          ? `${saved.code} moved to ${phases.find((p) => p.seq === saved.phaseSeq)?.code ?? 'another phase'}`
          : `${saved.code} ${saved.title} saved`,
    });
  }

  async function addTask(afterId: string) {
    if (adding) return;
    setAdding(true);
    const res = await insertTaskBelow({ afterId });
    setAdding(false);
    if (!res.ok) return toast(res.error, { tone: 'error', duration: 6000 });
    remember([res.data]);
    setTasks((ts) => placeAfter(ts, afterId, res.data));
    toast(`${res.data.code} added · a Tracker cell for each of ${plural(clients.length, 'client')}`);
    setHighlight(res.data.id);
    setFocusId(res.data.id);
  }

  // ---------------------------------------------------------------- reorder
  function reorder(kind: Tab, ids: string[], movedId: string, overId: string) {
    if (kind === 'clients') setClients((cs) => ids.map((id) => cs.find((c) => c.id === id)!));
    if (kind === 'team') setTeam((ms) => ids.map((id) => ms.find((m) => m.id === id)!));
    let allIds = ids;
    let moved: { id: string; phaseSeq: number } | undefined;
    if (kind === 'tasks') {
      // Reorder inside the shown phase, keeping every other task where it is.
      const inPhase = new Set(ids);
      const others = tasks.filter((t) => !inPhase.has(t.id));
      const firstIndex = tasks.findIndex((t) => inPhase.has(t.id));
      const reordered = ids.map((id) => tasks.find((t) => t.id === id)!);
      const next = [...others.slice(0, firstIndex), ...reordered, ...others.slice(firstIndex)];
      setTasks(next);
      allIds = next.map((t) => t.id);
      const over = tasks.find((t) => t.id === overId);
      const self = tasks.find((t) => t.id === movedId);
      if (over && self && over.phaseSeq !== self.phaseSeq) moved = { id: movedId, phaseSeq: over.phaseSeq };
    }
    setHighlight(movedId);
    void serial.run(`reorder:${kind}`, () => reorderRows({ kind, ids: allIds, moved })).then((out) => {
      if (out.kind === 'ok') toast(kind === 'team' ? 'Order saved · weekly table tabs follow it' : 'Order saved · the Tracker shows it now');
      if (out.kind === 'error') {
        toast(out.error, { tone: 'error', duration: 6000 });
        router.refresh();
      }
    });
  }

  // ---------------------------------------------------------------- team
  function editMember(m: ManageMember, field: 'name' | 'function' | 'email', raw: string) {
    const value = raw.trim();
    if (m[field] === value) return;
    if (field === 'name' && !value) return rejectLocally('member', m.id, field, 'Enter a name.');
    if (field === 'email' && !EMAIL_RE.test(value)) return rejectLocally('member', m.id, field, 'Enter a valid email address.');
    const f = field === 'email' ? ('work_email' as const) : field;
    void mutateRow({
      kind: 'member',
      row: m,
      field,
      patch: { [field]: value } as Partial<ManageMember>,
      setRows: setTeam,
      call: () => updateMemberField({ id: m.id, field: f, value }),
      success: (saved) => `${saved.name} saved`,
    });
  }

  function flag(m: ManageMember, field: 'isLead' | 'isAdmin', value: boolean) {
    if (field === 'isAdmin' && !value && m.isAdmin && team.filter((x) => x.isAdmin).length <= 1) {
      toast('Cadence needs at least one Admin. Make someone else Admin first.', { tone: 'error' });
      return;
    }
    void mutateRow({
      kind: 'member',
      row: m,
      field,
      patch: { [field]: value } as Partial<ManageMember>,
      setRows: setTeam,
      call: () => updateMemberField({ id: m.id, field: field === 'isLead' ? 'is_lead' : 'is_admin', value }),
      success: (saved) =>
        field === 'isAdmin'
          ? saved.isAdmin
            ? `${saved.name} is now an Admin`
            : `${saved.name} is no longer an Admin`
          : saved.isLead
            ? `${saved.name} is now a Lead`
            : `${saved.name} is no longer a Lead`,
    });
  }

  // ---------------------------------------------------------------- archive, restore, deactivate
  async function setClientArchived(c: ManageClient, archived: boolean): Promise<boolean> {
    const res = await archiveClient({ id: c.id, archived });
    if (!res.ok) {
      toast(res.error, { tone: 'error', duration: 6000 });
      return false;
    }
    if (archived) {
      setClients((cs) => cs.filter((x) => x.id !== c.id));
      setArchivedClients((cs) => [res.data, ...cs.filter((x) => x.id !== c.id)]);
      toast(`${clientLabel(c)} archived`, { action: { label: 'Undo', onClick: () => void setClientArchived(res.data, false) }, duration: 8000 });
    } else {
      setArchivedClients((cs) => cs.filter((x) => x.id !== c.id));
      setClients((cs) => [...cs.filter((x) => x.id !== c.id), res.data]);
      toast(`${clientLabel(c)} restored`);
      router.refresh();
    }
    return true;
  }

  async function setTaskArchived(t: ManageTask, archived: boolean): Promise<boolean> {
    const res = await archiveTask({ id: t.id, archived });
    if (!res.ok) {
      toast(res.error, { tone: 'error', duration: 6000 });
      return false;
    }
    if (archived) {
      setTasks((ts) => ts.filter((x) => x.id !== t.id));
      setArchivedTasks((ts) => [res.data, ...ts.filter((x) => x.id !== t.id)]);
      toast(`${t.code} ${t.title} archived`, { action: { label: 'Undo', onClick: () => void setTaskArchived(res.data, false) }, duration: 8000 });
    } else {
      setArchivedTasks((ts) => ts.filter((x) => x.id !== t.id));
      setTasks((ts) => [...ts.filter((x) => x.id !== t.id), res.data]);
      if (!phases.some((p) => p.seq === res.data.phaseSeq)) router.refresh();
      toast(`${t.code} ${t.title} restored`);
    }
    return true;
  }

  async function setMemberActiveState(m: ManageMember, active: boolean): Promise<boolean> {
    const res = await setMemberActive({ id: m.id, active });
    if (!res.ok) {
      toast(res.error, { tone: 'error', duration: 6000 });
      return false;
    }
    if (!active) {
      setTeam((ms) => ms.filter((x) => x.id !== m.id));
      setInactiveTeam((ms) => [res.data, ...ms.filter((x) => x.id !== m.id)]);
      toast(`${m.name} deactivated`, { action: { label: 'Undo', onClick: () => void setMemberActiveState(res.data, true) }, duration: 8000 });
    } else {
      setInactiveTeam((ms) => ms.filter((x) => x.id !== m.id));
      setTeam((ms) => [...ms.filter((x) => x.id !== m.id), res.data]);
      toast(`${m.name} can sign in again`);
    }
    return true;
  }

  const counts = { clients: clients.length, tasks: tasks.length, team: team.length };
  const noTasks = tasks.length === 0;

  function headerAdd() {
    if (tab === 'clients') setClientModal({ afterId: null });
    else if (tab === 'tasks') {
      const last = phaseTasks.at(-1);
      if (last) void addTask(last.id);
    } else setMemberModal({ afterId: team.at(-1)?.id ?? null });
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h2 className="page-title">Manage</h2>
          <p className="page-sub">Only Admins can edit · every change is logged</p>
        </div>
        <div className="flex-1" />
        {tab === 'tasks' && noTasks ? null : (
          <Button variant="primary" onClick={headerAdd} disabled={adding || (tab === 'tasks' && phaseTasks.length === 0)} aria-busy={adding || undefined}>
            {adding ? 'Adding' : { clients: '+ Add client', tasks: '+ Add task', team: '+ Add member' }[tab]}
          </Button>
        )}
      </div>
      <div className="info mb-3">
        <span>
          {tab === 'tasks' && noTasks ? (
            'Start with a phase and its first task. After that, edit any cell in place, hover a row to insert below it, and drag the handle to reorder.'
          ) : (
            <>
              Edit any cell in place. Hover a row and click <b>+</b> on its left edge to add a row below it. Drag the 6-dot handle to
              reorder. Changes update the <b>Tracker</b>, <b>Weekly tables</b> and the <b>Client portal</b> straight away.
            </>
          )}
        </span>
      </div>
      <Tabs
        label="Manage"
        value={tab}
        onChange={(k) => {
          setTab(k);
          window.history.replaceState(null, '', `/manage?tab=${k}`);
        }}
        items={[
          { value: 'clients', label: 'Clients', count: counts.clients },
          { value: 'tasks', label: 'Tasks', count: counts.tasks },
          { value: 'team', label: 'Team', count: counts.team },
        ]}
      />

      {tab === 'clients' ? (
        <>
          <div className="tbl-wrap">
            <table className="tbl mtbl" id="mClients" style={{ minWidth: 1400 }}>
              <thead>
                <tr>
                  <th style={{ width: 84 }}>Client ID</th>
                  <th style={{ minWidth: 200 }}>Client name</th>
                  <th style={{ width: 140 }}>Onboarding</th>
                  <th style={{ width: 92 }}>New / Old</th>
                  <th style={{ width: 132 }}>Client type</th>
                  <th style={{ width: 240 }}>Portal email</th>
                  <th style={{ minWidth: 220 }}>Services</th>
                  <th style={{ minWidth: 260 }}>Assigned team</th>
                  <th style={{ width: 48 }} aria-label="Actions" />
                </tr>
              </thead>
              {clients.length === 0 ? (
                <tbody>
                  <tr>
                    <td colSpan={10} className="tbl-empty">
                      No clients yet. Use Add client to create the first one; it gets a Tracker row and a portal.
                    </td>
                  </tr>
                </tbody>
              ) : (
                <SortableBody ids={clients.map((c) => c.id)} onReorder={() => undefined} disabled>
                  {clients.map((c) => {
                    const on = assignedTo.get(c.id) ?? [];
                    const members = team.filter((m) => !m.isAdmin);
                    const assigned = members.filter((m) => on.includes(m.id));
                    const staffMail = isStaffEmail(c.portalEmail, staffEmails);
                    const free = members.filter((m) => !on.includes(m.id));
                    return (
                      <SortableRow
                        key={c.id}
                        id={c.id}
                        name={clientLabel(c)}
                        highlight={highlight === c.id}
                        pending={c.id.startsWith('tmp-')}
                        plain
                      >
                        <td className="font-semibold whitespace-nowrap">{c.code}</td>
                        <td>
                          <TextCell
                            value={c.name}
                            rev={revOf(c.id)}
                            label={`Name of ${c.code}`}
                            maxLength={LIMITS.clientName}
                            error={errOf('client', c.id, 'name')}
                            onSave={(v) => editClient(c, 'name', v)}
                          />
                        </td>
                        <td>
                          <input
                            key={`${c.onboarding}|${revOf(c.id)}`}
                            type="date"
                            className="cellin"
                            defaultValue={c.onboarding}
                            aria-label={`Onboarding date of ${c.name}`}
                            onBlur={(e) => e.target.value && editClient(c, 'onboarding', e.target.value)}
                          />
                        </td>
                        <td>
                          <SelectCell
                            value={c.newOld}
                            options={['New', 'Old']}
                            label={`New or old, ${c.name}`}
                            onChange={(v) => editClient(c, 'newOld', v)}
                          />
                        </td>
                        <td>
                          <SelectCell
                            value={c.type}
                            options={CLIENT_TYPES}
                            label={`Client type of ${c.name}`}
                            onChange={(v) => editClient(c, 'type', v)}
                          />
                        </td>
                        <td>
                          <div className="flex items-center gap-1.5">
                            <div className="min-w-0 flex-1">
                              <TextCell
                                value={c.portalEmail}
                                rev={revOf(c.id)}
                                type="email"
                                label={`Portal email of ${c.name}`}
                                placeholder="owner@client.com"
                                maxLength={LIMITS.email}
                                error={errOf('client', c.id, 'portalEmail')}
                                onSave={(v) => editClient(c, 'portalEmail', v)}
                              />
                            </div>
                            <span title={staffMail ? STAFF_PORTAL_EMAIL_ERROR : c.portalEmail ? 'Copy portal link' : 'Add a portal email to enable'} className="inline-flex flex-none">
                              <button
                                type="button"
                                className="btn btn-quiet btn-icon"
                                style={{ padding: 0, width: 28, height: 28, justifyContent: 'center' }}
                                aria-label={`Copy portal link for ${c.name}`}
                                disabled={!c.portalEmail || staffMail}
                                onClick={async () => {
                                  const r = await copyText(portalLink(window.location.origin, c.portalEmail));
                                  toast(r === 'copied' ? 'Portal link copied' : 'Could not copy. Select the link and copy it by hand.', r === 'copied' ? undefined : { tone: 'error' });
                                }}
                              >
                                <Link2 size={14} aria-hidden="true" />
                              </button>
                            </span>
                          </div>
                          {sharedEmail(c) ? (
                            <div className="err" role="status" data-testid="shared-email">
                              Also used by {sharedEmail(c)}. Each client needs its own portal email.
                            </div>
                          ) : null}
                        </td>
                        <td>
                          <ServicesPicker value={c.services} label={c.name} onChange={(next) => setServices(c, next)} />
                        </td>
                        <td>
                          <div className="achips">
                            {assigned.map((m) => (
                              <span key={m.id} className="achip" title={m.function ? `${m.name} · ${m.function}` : m.name}>
                                {m.name}
                                <button
                                  type="button"
                                  aria-label={`Remove ${m.name} from ${c.name}`}
                                  title="Remove"
                                  onClick={() => void toggleAssign(m.id, c.id, false)}
                                >
                                  <X size={11} aria-hidden="true" />
                                </button>
                                {free.length ? (
                                  <select
                                    className="amove"
                                    value=""
                                    aria-label={`Move ${c.name} from ${m.name} to`}
                                    onChange={(e) => e.target.value && void moveClient(c.id, m.id, e.target.value)}
                                  >
                                    <option value="">Move to</option>
                                    {free.map((f) => (
                                      <option key={f.id} value={f.id}>
                                        {f.name}
                                      </option>
                                    ))}
                                  </select>
                                ) : null}
                              </span>
                            ))}
                            {free.length ? (
                              <select
                                className="asel"
                                value=""
                                aria-label={`Assign a member to ${c.name}`}
                                onChange={(e) => e.target.value && void toggleAssign(e.target.value, c.id, true)}
                              >
                                <option value="">+ Assign</option>
                                {free.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.name}
                                  </option>
                                ))}
                              </select>
                            ) : assigned.length === 0 ? (
                              <span className="text-[11.5px] text-muted">Add a team member first</span>
                            ) : null}
                          </div>
                        </td>
                        <td className="text-center">
                          <IconButton label={`Archive ${c.name}`} icon={<Archive size={14} />} onClick={() => setConfirm({ kind: 'client', row: c })} />
                        </td>
                      </SortableRow>
                    );
                  })}
                </SortableBody>
              )}
            </table>
          </div>
          <ArchivedList
            title="Archived clients"
            rows={archivedClients.map((c) => ({ id: c.id, label: clientLabel(c), restore: () => setClientArchived(c, false) }))}
          />
        </>
      ) : null}

      {tab === 'tasks' && noTasks ? (
        <div className="empty">
          <p className="m-0">
            No phases or tasks yet. Add a phase code, a phase name and the first task. Each client then gets a Tracker cell for it.
          </p>
          <Button variant="primary" className="mt-3" onClick={() => setPhaseModal(true)}>
            Add first phase & task
          </Button>
        </div>
      ) : null}

      {tab === 'tasks' && !noTasks ? (
        <>
          <div className="toolbar">
            <Segmented
              label="Phase"
              value={String(phaseSeq)}
              onChange={(v) => setPhaseSeq(Number(v))}
              options={phases.map((p) => ({
                value: String(p.seq),
                label: p.code,
                count: tasks.filter((t) => t.phaseSeq === p.seq).length,
                title: `${p.code} · ${p.name}`,
              }))}
            />
            <Button size="sm" className="ml-auto" onClick={() => setPhaseModal(true)}>
              + Add phase
            </Button>
          </div>
          <div className="tbl-wrap">
            <table className="tbl mtbl" id="mTasks" style={{ minWidth: 1180 }}>
              <thead>
                <tr>
                  <th className="dhh" aria-label="Reorder" />
                  <th style={{ width: 40 }}>#</th>
                  <th style={{ width: 92 }}>Key</th>
                  <th style={{ minWidth: 220 }}>Task</th>
                  <th style={{ width: 210 }}>Owner</th>
                  <th style={{ width: 150 }}>When</th>
                  <th style={{ width: 76 }} title="Days after onboarding. 0 is the onboarding day.">
                    Start
                  </th>
                  <th style={{ width: 76 }} title="Days after onboarding. On or after Start.">
                    End
                  </th>
                  <th style={{ width: 180 }}>Phase</th>
                  <th style={{ width: 70 }}>Portal</th>
                  <th style={{ width: 48 }} aria-label="Actions" />
                </tr>
              </thead>
              {phaseTasks.length === 0 ? (
                <tbody>
                  <tr>
                    <td colSpan={11} className="tbl-empty">
                      No tasks in this phase.
                    </td>
                  </tr>
                </tbody>
              ) : (
                <SortableBody ids={phaseTasks.map((t) => t.id)} onReorder={(ids, moved, over) => reorder('tasks', ids, moved, over)}>
                  {phaseTasks.map((t, i) => (
                    <SortableRow
                      key={t.id}
                      id={t.id}
                      name={`${t.code} ${t.title}`}
                      highlight={highlight === t.id}
                      pending={t.id.startsWith('tmp-')}
                      onInsert={adding || t.id.startsWith('tmp-') ? undefined : () => void addTask(t.id)}
                    >
                      <td className="text-muted">{i + 1}</td>
                      <td className="whitespace-nowrap font-semibold">{t.code}</td>
                      <td>
                        <TextCell
                          value={t.title}
                          rev={revOf(t.id)}
                          label={`Title of ${t.code}`}
                          maxLength={LIMITS.taskTitle}
                          error={errOf('task', t.id, 'title')}
                          onSave={(v) => editTask(t, 'title', v)}
                        />
                      </td>
                      <td>
                        <OwnerCell
                          value={t.owner}
                          choices={ownerChoices}
                          label={t.code}
                          error={errOf('task', t.id, 'owner')}
                          onChange={(v) => editTask(t, 'owner', v)}
                        />
                      </td>
                      <td>
                        <TextCell
                          value={t.when}
                          rev={revOf(t.id)}
                          label={`When for ${t.code}`}
                          placeholder="Day 5, By Day 10, Days 31-40"
                          maxLength={80}
                          error={errOf('task', t.id, 'when')}
                          onSave={(v) => editTask(t, 'when', v)}
                        />
                      </td>
                      <td>
                        <NumberCell
                          value={t.start}
                          rev={revOf(t.id)}
                          label={`Start day of ${t.code}`}
                          error={errOf('task', t.id, 'start')}
                          onSave={(v) => editTask(t, 'start', v)}
                        />
                      </td>
                      <td>
                        <NumberCell
                          value={t.end}
                          rev={revOf(t.id)}
                          label={`End day of ${t.code}`}
                          error={errOf('task', t.id, 'end')}
                          onSave={(v) => editTask(t, 'end', v)}
                        />
                      </td>
                      <td>
                        <SelectCell
                          value={String(t.phaseSeq)}
                          options={phases.map((p) => String(p.seq))}
                          display={(v) => {
                            const p = phases.find((x) => String(x.seq) === v);
                            return p ? `${p.code} · ${p.name}` : v;
                          }}
                          label={`Phase of ${t.code}`}
                          onChange={(v) => editTask(t, 'phaseSeq', Number(v))}
                        />
                      </td>
                      <td>
                        <Toggle checked={t.visible} label={`Show ${t.code} on client portals by default`} onChange={(v) => editTask(t, 'visible', v)} />
                      </td>
                      <td className="text-center">
                        <IconButton label={`Archive ${t.code}`} icon={<Archive size={14} />} onClick={() => setConfirm({ kind: 'task', row: t })} />
                      </td>
                    </SortableRow>
                  ))}
                </SortableBody>
              )}
            </table>
          </div>
          <ArchivedList
            title="Archived tasks"
            rows={archivedTasks.map((t) => ({ id: t.id, label: `${t.code} ${t.title}`, restore: () => setTaskArchived(t, false) }))}
          />
        </>
      ) : null}

      {tab === 'team' ? (
        <>
          <div className="tbl-wrap">
            <table className="tbl mtbl" id="mTeam" style={{ minWidth: 1240 }}>
              <thead>
                <tr>
                  <th className="dhh" aria-label="Reorder" />
                  <th style={{ minWidth: 200 }}>Name</th>
                  <th style={{ width: 150 }}>Function</th>
                  <th style={{ width: 230 }}>Work email</th>
                  <th style={{ width: 270 }}>Login password</th>
                  <th style={{ minWidth: 220 }}>Assigned projects</th>
                  <th style={{ width: 56 }}>Lead</th>
                  <th style={{ width: 60 }}>Admin</th>
                  <th style={{ width: 48 }} aria-label="Actions" />
                </tr>
              </thead>
              <SortableBody ids={team.map((m) => m.id)} onReorder={(ids, moved, over) => reorder('team', ids, moved, over)}>
                {team.map((m) => {
                  const projects = projectsOf(m.id);
                  const names = projects.map((id) => clients.find((c) => c.id === id)?.name).filter(Boolean) as string[];
                  return (
                    <SortableRow
                      key={m.id}
                      id={m.id}
                      name={m.name}
                      highlight={highlight === m.id}
                      pending={m.id.startsWith('tmp-')}
                      onInsert={m.id.startsWith('tmp-') ? undefined : () => setMemberModal({ afterId: m.id })}
                    >
                      <td className="font-semibold">
                        <div className="flex items-center gap-2">
                          <Avatar name={m.short} color={m.color} size="sm" />
                          <TextCell
                            value={m.name}
                            rev={revOf(m.id)}
                            label={`Name of ${m.short}`}
                            maxLength={LIMITS.memberName}
                            error={errOf('member', m.id, 'name')}
                            onSave={(v) => editMember(m, 'name', v)}
                          />
                        </div>
                      </td>
                      <td>
                        <TextCell
                          value={m.function}
                          rev={revOf(m.id)}
                          label={`Function of ${m.short}`}
                          maxLength={LIMITS.memberFunction}
                          error={errOf('member', m.id, 'function')}
                          onSave={(v) => editMember(m, 'function', v)}
                        />
                      </td>
                      <td>
                        <TextCell
                          value={m.email}
                          rev={revOf(m.id)}
                          type="email"
                          label={`Work email of ${m.short}`}
                          placeholder="name@company.com"
                          maxLength={LIMITS.email}
                          error={errOf('member', m.id, 'email')}
                          onSave={(v) => editMember(m, 'email', v)}
                        />
                      </td>
                      <td>
                        <PasswordCell userId={m.id} name={m.name} />
                      </td>
                      <td>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button size="sm" onClick={() => setProjectsFor({ id: m.id, short: m.short })}>
                            {plural(projects.length, 'project')} · View all
                          </Button>
                          <span className="text-[11.5px] text-muted" title={names.join(', ')}>
                            {m.isAdmin && projects.length === clients.length
                              ? 'All clients (Admin)'
                              : names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2} more` : '')}
                          </span>
                        </div>
                      </td>
                      <td>
                        <Toggle checked={m.isLead} label={`${m.name} is a Lead`} onChange={(v) => flag(m, 'isLead', v)} />
                      </td>
                      <td>
                        <Toggle checked={m.isAdmin} label={`${m.name} is an Admin`} onChange={(v) => flag(m, 'isAdmin', v)} />
                      </td>
                      <td className="text-center">
                        <IconButton label={`Deactivate ${m.name}`} icon={<UserX size={14} />} onClick={() => setConfirm({ kind: 'member', row: m })} />
                      </td>
                    </SortableRow>
                  );
                })}
              </SortableBody>
            </table>
          </div>
          <ArchivedList
            title="Deactivated members"
            restoreLabel="Reactivate"
            rows={inactiveTeam.map((m) => ({ id: m.id, label: m.name, restore: () => setMemberActiveState(m, true) }))}
          />
          <IntegrationCards initial={props.integrations} />
        </>
      ) : null}

      <ConfirmDialog
        open={confirm !== null}
        title={
          confirm?.kind === 'member'
            ? `Deactivate ${confirm.row.name}?`
            : confirm?.kind === 'task'
              ? `Archive ${confirm.row.code}?`
              : `Archive ${confirm?.row.name ?? 'client'}?`
        }
        confirmLabel={confirm?.kind === 'member' ? 'Deactivate' : 'Archive'}
        busyLabel={confirm?.kind === 'member' ? 'Deactivating' : 'Archiving'}
        danger
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          if (!confirm) return;
          if (confirm.kind === 'client') return setClientArchived(confirm.row, true);
          if (confirm.kind === 'task') return setTaskArchived(confirm.row, true);
          return setMemberActiveState(confirm.row, false);
        }}
      >
        {confirm?.kind === 'client' ? (
          <p className="m-0">
            {clientLabel(confirm.row)} leaves Manage, the Tracker, weekly tables, Client 360 and search, and its portal stops signing in.
            Nothing is deleted: restore it any time from Archived clients.
          </p>
        ) : confirm?.kind === 'task' ? (
          <p className="m-0">
            {confirm.row.code} {confirm.row.title} leaves the Tracker, weekly tables and client portals. Its cells and proof links are
            kept: restore it any time from Archived tasks.
          </p>
        ) : confirm?.kind === 'member' ? (
          <p className="m-0">
            {confirm.row.name} can no longer sign in and leaves team lists and weekly tables. Their history stays. Reactivate them any
            time from Deactivated members.
          </p>
        ) : null}
      </ConfirmDialog>

      <PhaseModal
        open={phaseModal}
        first={noTasks}
        defaultCode={`P${phases.length + 1}`}
        owners={ownerChoices}
        defaultOwner={team.find((m) => m.isAdmin)?.short ?? team[0]?.short ?? ''}
        onClose={() => setPhaseModal(false)}
        draft={phaseDraft}
        onSave={async (input) => {
          // Show the phase and its task at once; the server's row replaces them when it answers.
          const tmpId = `tmp-${crypto.randomUUID()}`;
          const seq = Math.max(0, ...phases.map((p) => p.seq)) + 1;
          const phase = { seq, code: input.phaseCode.trim().toUpperCase(), name: input.phaseName.trim() };
          const temp: ManageTask = {
            id: tmpId,
            code: '...',
            phaseSeq: seq,
            title: input.title.trim(),
            owner: input.ownerLabel,
            when: 'Day 1',
            start: 0,
            end: 0,
            visible: true,
          };
          setPhaseDraft(null);
          setPhases((ps) => [...ps, phase].sort((a, b) => a.seq - b.seq));
          setTasks((ts) => [...ts, temp]);
          setPhaseSeq(seq);
          setPhaseModal(false);
          const res = await insertPhase(input);
          if (!res.ok) {
            setPhases((ps) => ps.filter((p) => p.seq !== seq));
            setTasks((ts) => ts.filter((t) => t.id !== tmpId));
            setPhaseSeq(phases[0]?.seq ?? 1);
            setPhaseDraft(input);
            setPhaseModal(true);
            toast(res.error, { tone: 'error', duration: 6000 });
            return res;
          }
          remember([res.data.task]);
          setPhases((ps) => [...ps.filter((p) => p.seq !== seq && p.seq !== res.data.phase.seq), res.data.phase].sort((a, b) => a.seq - b.seq));
          setTasks((ts) => ts.map((t) => (t.id === tmpId ? res.data.task : t)));
          setPhaseSeq(res.data.phase.seq);
          setHighlight(res.data.task.id);
          setFocusId(res.data.task.id);
          toast(`${res.data.phase.code} added with ${res.data.task.code} · one Tracker cell per client`);
          return res;
        }}
      />
      <ClientModal
        open={clientModal !== null}
        clients={clients}
        onClose={() => setClientModal(null)}
        draft={clientDraft}
        onSave={async (v) => {
          // The row shows at once at the top (newest client ID first), dimmed until the server answers.
          const tmpId = `tmp-${crypto.randomUUID()}`;
          const nextNo = Math.max(0, ...clients.map((c) => Number(c.code.slice(4)) || 0)) + 1;
          const temp: ManageClient = {
            id: tmpId,
            code: `PXL-${String(nextNo).padStart(3, '0')}`,
            name: v.name,
            type: v.type,
            newOld: 'New',
            onboarding: v.onboarding,
            portalEmail: '',
            services: v.services ?? [],
          };
          setClientDraft(null);
          setClients((cs) => [temp, ...cs]);
          setClientModal(null);
          setHighlight(tmpId);
          const res = await insertClient({ ...v, services: normalizeServices(v.services ?? []), afterId: null });
          if (!res.ok) {
            setClients((cs) => cs.filter((c) => c.id !== tmpId));
            setClientDraft(v);
            setClientModal({ afterId: null });
            toast(res.fieldErrors?.name ?? res.error, { tone: 'error', duration: 6000 });
            return res;
          }
          remember([res.data]);
          setClients((cs) => cs.map((c) => (c.id === tmpId ? res.data : c)));
          setHighlight(res.data.id);
          toast(`${clientLabel(res.data)} added · now in the Tracker`);
          refreshSoon();
          return res;
        }}
      />
      <AssignedProjectsPanel member={projectsFor} onClose={() => setProjectsFor(null)} onChanged={() => router.refresh()} />
      <NewMemberModal
        open={memberModal !== null}
        team={[...team, ...inactiveTeam]}
        onClose={() => setMemberModal(null)}
        draft={memberDraft}
        onSave={async (v) => {
          const afterId = memberModal?.afterId ?? null;
          // The row shows at once; the server's row replaces it when the account is ready.
          const tmpId = `tmp-${crypto.randomUUID()}`;
          const temp: ManageMember = {
            id: tmpId,
            name: v.name,
            short: v.name.split(/\s+/)[0] ?? v.name,
            function: v.function,
            email: v.email,
            isAdmin: false,
            isLead: false,
            color: null,
          };
          setMemberDraft(null);
          setTeam((ms) => placeAfter(ms, afterId, temp));
          setMemberModal(null);
          const res = await addTeamMember({ ...v, afterId: afterId ?? undefined });
          if (!res.ok) {
            setTeam((ms) => ms.filter((m) => m.id !== tmpId));
            setMemberDraft(v);
            setMemberModal({ afterId });
            toast(res.error, { tone: 'error', duration: 6000 });
            return res;
          }
          remember([res.data.member]);
          setTeam((ms) => ms.map((m) => (m.id === tmpId ? res.data.member : m)));
          setHighlight(res.data.member.id);
          toast(`${res.data.member.name} added · weekly table created. Their first password is under the eye icon.`);
          return res;
        }}
      />
    </>
  );
}

/**
 * A cell's error as a popover in <body>, positioned from the cell, so the table's
 * scroll wrapper can never clip it and the row never grows. It opens below the
 * cell, flips above near the bottom of the window, and closes on scroll,
 * resize, Escape or when focus moves to another cell.
 */
function CellError({ msg }: { msg?: string }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [gone, setGone] = useState(false);

  useEffect(() => setGone(false), [msg]);
  const shownAt = useRef(0);
  useEffect(() => {
    shownAt.current = Date.now();
  }, [msg]);
  const text = msg?.replace(/\u200b/g, '');

  useLayoutEffect(() => {
    if (!msg || gone) return setPos(null);
    const cell = anchor.current?.closest('td');
    const box = tip.current?.getBoundingClientRect();
    if (!cell || !box) return;
    const r = cell.getBoundingClientRect();
    const below = r.bottom + 4;
    const top = below + box.height > window.innerHeight - 8 ? Math.max(8, r.top - box.height - 4) : below;
    const left = Math.min(Math.max(8, r.left + 4), Math.max(8, window.innerWidth - box.width - 8));
    setPos({ left, top });
  }, [msg, gone]);

  useEffect(() => {
    if (!msg) return;
    const hide = () => setGone(true);
    const onFocus = (e: FocusEvent) => {
      const cell = anchor.current?.closest('td');
      // The blur that raised the error also moves focus on; give the popover a moment before focus changes can hide it.
      if (Date.now() - shownAt.current < 400) return;
      if (cell && e.target instanceof Node && !cell.contains(e.target)) hide();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && hide();
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('keydown', onKey);
    };
  }, [msg]);

  return (
    <>
      <span ref={anchor} className="cell-err-anchor" aria-hidden="true" />
      {msg && !gone && typeof document !== 'undefined'
        ? createPortal(
            <span
              ref={tip}
              className="cell-err"
              role="alert"
              style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
            >
              {text}
            </span>,
            document.body,
          )
        : null}
    </>
  );
}

function TextCell({
  value,
  rev,
  label,
  placeholder,
  maxLength,
  type = 'text',
  error,
  onSave,
}: {
  value: string;
  rev: number;
  label: string;
  placeholder?: string;
  maxLength?: number;
  type?: 'text' | 'email';
  error?: string;
  onSave: (v: string) => void;
}) {
  return (
    <>
      <input
        key={`${value}|${rev}`}
        className="cellin"
        type={type}
        defaultValue={value}
        aria-label={label}
        aria-invalid={error ? true : undefined}
        title={value || undefined}
        placeholder={placeholder}
        maxLength={maxLength}
        onBlur={(e) => {
          const v = e.target.value.trim();
          if (v !== value) onSave(v);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            e.currentTarget.value = value;
            e.currentTarget.blur();
          }
        }}
      />
      <CellError msg={error} />
    </>
  );
}

function NumberCell({ value, rev, label, error, onSave }: { value: number; rev: number; label: string; error?: string; onSave: (v: number) => void }) {
  return (
    <>
      <input
        key={`${value}|${rev}`}
        className="cellin"
        type="number"
        inputMode="numeric"
        min={0}
        step={1}
        defaultValue={value}
        aria-label={label}
        aria-invalid={error ? true : undefined}
        onBlur={(e) => {
          const raw = e.target.value.trim();
          if (raw === '') {
            e.target.value = String(value);
            return;
          }
          const v = Number(raw);
          if (v !== value) onSave(v);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            e.currentTarget.value = String(value);
            e.currentTarget.blur();
          }
        }}
      />
      <CellError msg={error} />
    </>
  );
}

function SelectCell({
  value,
  options,
  label,
  display,
  onChange,
}: {
  value: string;
  options: readonly string[];
  label: string;
  display?: (v: string) => string;
  onChange: (v: string) => void;
}) {
  return (
    <select className="cellin" value={value} aria-label={label} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => (
        <option key={o} value={o}>
          {display ? display(o) : o}
        </option>
      ))}
    </select>
  );
}

/** Owner: one or more team members, picked from the team (never free text). */
function OwnerCell({
  value,
  choices,
  label,
  error,
  onChange,
}: {
  value: string;
  choices: string[];
  label: string;
  error?: string;
  onChange: (v: string) => void;
}) {
  const owners = splitOwners(value);
  const free = choices.filter((c) => !owners.some((o) => o.toLowerCase() === c.toLowerCase()));
  return (
    <>
      <div className="achips">
        {owners.map((o) => (
          <span key={o} className="achip">
            {o}
            {owners.length > 1 ? (
              <button
                type="button"
                aria-label={`Remove ${o} as owner of ${label}`}
                title="Remove"
                onClick={() => onChange(owners.filter((x) => x !== o).join(' / '))}
              >
                <X size={11} aria-hidden="true" />
              </button>
            ) : null}
          </span>
        ))}
        {free.length ? (
          <select
            className="asel"
            value=""
            aria-label={`Add an owner to ${label}`}
            onChange={(e) => e.target.value && onChange([...owners, e.target.value].join(' / '))}
          >
            <option value="">+ Owner</option>
            {free.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      <CellError msg={error} />
    </>
  );
}

function ArchivedList({
  title,
  rows,
  restoreLabel = 'Restore',
}: {
  title: string;
  rows: Array<{ id: string; label: string; restore: () => Promise<boolean> }>;
  restoreLabel?: string;
}) {
  const [pending, setPending] = useState<string | null>(null);
  if (rows.length === 0) return null;
  return (
    <details className="arch">
      <summary>
        {title} ({rows.length})
      </summary>
      <ul>
        {rows.map((r) => (
          <li key={r.id}>
            <span>{r.label}</span>
            <Button
              size="sm"
              disabled={pending !== null}
              onClick={async () => {
                setPending(r.id);
                await r.restore();
                setPending(null);
              }}
            >
              {pending === r.id ? 'Working' : restoreLabel}
            </Button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function useFormErrors() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const field = (k: string): ReactNode =>
    errors[k] ? (
      <span className="err" role="alert">
        {errors[k]}
      </span>
    ) : null;
  return { errors, setErrors, field };
}

function ClientModal({
  open,
  clients,
  onClose,
  onSave,
  draft,
}: {
  open: boolean;
  clients: ManageClient[];
  onClose: () => void;
  onSave: (v: { name: string; onboarding: string; type: (typeof CLIENT_TYPES)[number]; services?: string[] }) => Promise<ActionResult<unknown>>;
  draft?: { name: string; onboarding: string; type: (typeof CLIENT_TYPES)[number]; services?: string[] } | null;
}) {
  const [name, setName] = useState('');
  const [onboarding, setOnboarding] = useState('');
  const [type, setType] = useState<(typeof CLIENT_TYPES)[number]>(CLIENT_TYPES[0]);
  const [services, setServices] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const { errors, setErrors, field } = useFormErrors();
  useEffect(() => {
    if (!open) return;
    setAttempted(false);
    setServices(draft?.services ?? []);
    setName(draft?.name ?? '');
    setOnboarding(draft?.onboarding ?? todayIst());
    setType(draft?.type ?? CLIENT_TYPES[0]);
    setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, setErrors]);
  const twin = name.trim() ? clients.find((c) => sameName(c.name, name)) : undefined;
  const ready = name.trim().length > 0 && !twin && /^\d{4}-\d{2}-\d{2}$/.test(onboarding);
  const nameCapped = name.length >= LIMITS.clientName;
  const nameMsg = attempted && !name.trim() ? 'Name the client.' : nameCapped ? `Max ${LIMITS.clientName} characters` : null;
  async function submit() {
    if (busy) return;
    setAttempted(true);
    if (!ready) return;
    setBusy(true);
    const res = await onSave({ name: name.trim(), onboarding, type, services });
    setBusy(false);
    if (!res.ok) setErrors({ form: res.error, ...(res.fieldErrors ?? {}) });
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add client"
      footer={
        <>
          <Button variant="quiet" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => void submit()} aria-busy={busy || undefined}>
            {busy ? 'Adding' : 'Add client'}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-3"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="fl">
          Client name
          <input
            className="inp"
            value={name}
            maxLength={LIMITS.clientName}
            aria-invalid={twin || nameMsg ? true : undefined}
            onChange={(e) => {
              setName(e.target.value);
              setErrors({});
            }}
          />
          {twin ? (
            <span className="err" role="alert">
              {twin.code} is already called {twin.name}. Use a different name.
            </span>
          ) : nameMsg ? (
            <span className="err" role="alert">
              {nameMsg}
            </span>
          ) : (
            field('name')
          )}
        </label>
        <label className="fl">
          Onboarding date
          <input className="inp" type="date" value={onboarding} onChange={(e) => setOnboarding(e.target.value)} />
          {field('onboarding')}
        </label>
        <label className="fl">
          Client type
          <select className="inp" value={type} onChange={(e) => setType(e.target.value as (typeof CLIENT_TYPES)[number])}>
            {CLIENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <div className="fl">
          Services (optional)
          <ServicesPicker value={services} label="this client" onChange={setServices} />
        </div>
        <p className="m-0 text-[11.5px] text-muted">Cadence gives it the next client ID and a Tracker cell for every task.</p>
        {errors.form && !errors.name ? (
          <span className="err" role="alert">
            {errors.form}
          </span>
        ) : null}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function PhaseModal({
  open,
  first,
  defaultCode,
  owners,
  defaultOwner,
  onClose,
  onSave,
  draft,
}: {
  open: boolean;
  first: boolean;
  defaultCode: string;
  owners: string[];
  defaultOwner: string;
  onClose: () => void;
  onSave: (v: { phaseCode: string; phaseName: string; title: string; ownerLabel: string }) => Promise<ActionResult<unknown>>;
  draft?: { phaseCode: string; phaseName: string; title: string; ownerLabel: string } | null;
}) {
  const [code, setCode] = useState(defaultCode);
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [owner, setOwner] = useState(defaultOwner);
  const [busy, setBusy] = useState(false);
  const { errors, setErrors, field } = useFormErrors();
  useEffect(() => {
    if (!open) return;
    setCode(draft?.phaseCode ?? defaultCode);
    setName(draft?.phaseName ?? '');
    setTitle(draft?.title ?? '');
    setOwner(draft?.ownerLabel ?? defaultOwner);
    setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const ready = code.trim() && name.trim() && title.trim() && owner && owners.length > 0;
  async function submit() {
    if (!ready || busy) return;
    setBusy(true);
    const res = await onSave({ phaseCode: code, phaseName: name, title, ownerLabel: owner });
    setBusy(false);
    if (!res.ok) setErrors({ form: res.error, ...(res.fieldErrors ?? {}) });
  }
  const heading = first ? 'Add first phase & task' : 'Add phase';
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={heading}
      footer={
        <>
          <Button variant="quiet" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy || !ready} onClick={() => void submit()} aria-busy={busy || undefined}>
            {busy ? 'Adding' : 'Add phase & task'}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {owners.length === 0 ? <p className="err mt-0">Add a team member first so the task has an owner.</p> : null}
        <label className="fl">
          Phase code
          <input className="inp" value={code} onChange={(e) => setCode(e.target.value)} placeholder="P1" maxLength={8} />
          {field('phaseCode')}
        </label>
        <label className="fl">
          Phase name
          <input className="inp" value={name} onChange={(e) => setName(e.target.value)} maxLength={LIMITS.phaseName} />
          {field('phaseName')}
        </label>
        <label className="fl">
          First task
          <input className="inp" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={LIMITS.taskTitle} />
          {field('title')}
        </label>
        <label className="fl">
          Owner
          <select className="inp" value={owner} onChange={(e) => setOwner(e.target.value)}>
            {owners.map((short) => (
              <option key={short} value={short}>
                {short}
              </option>
            ))}
          </select>
          {field('ownerLabel')}
        </label>
        <p className="m-0 text-[11.5px] text-muted">
          {first ? 'The phase comes first.' : 'The new phase goes after the last one.'} The task starts on Day 1; change its days on the row.
        </p>
        {errors.form && !errors.phaseCode && !errors.phaseName && !errors.title && !errors.ownerLabel ? (
          <span className="err" role="alert">
            {errors.form}
          </span>
        ) : null}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function NewMemberModal({
  open,
  team,
  onClose,
  onSave,
  draft,
}: {
  open: boolean;
  team: ManageMember[];
  onClose: () => void;
  onSave: (v: { name: string; function: string; email: string }) => Promise<ActionResult<unknown>>;
  draft?: { name: string; function: string; email: string } | null;
}) {
  const [name, setName] = useState('');
  const [fn, setFn] = useState('');
  const [email, setEmail] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const { errors, setErrors, field } = useFormErrors();
  useEffect(() => {
    if (!open) return;
    setName(draft?.name ?? '');
    setFn(draft?.function ?? '');
    setEmail(draft?.email ?? '');
    setTouched(false);
    setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, setErrors]);
  const emailOk = EMAIL_RE.test(email.trim());
  const emailTaken = emailOk && team.some((m) => m.email.toLowerCase() === email.trim().toLowerCase());
  const emailError = !email.trim() ? (touched ? 'Enter a valid email' : null) : !emailOk ? 'Enter a valid email' : emailTaken ? 'That email already has an account.' : null;
  const ready = name.trim().length > 0 && emailOk && !emailTaken;
  const nameMsg = touched && !name.trim() ? 'Enter a name.' : name.length >= LIMITS.memberName ? `Max ${LIMITS.memberName} characters` : null;
  const emailMsg = emailError ?? (email.length >= LIMITS.email ? `Max ${LIMITS.email} characters` : null);
  async function submit() {
    setTouched(true);
    if (!ready || busy) return;
    setBusy(true);
    const res = await onSave({ name: name.trim(), function: fn.trim(), email: email.trim() });
    setBusy(false);
    if (!res.ok) setErrors({ form: res.error, ...(res.fieldErrors ?? {}) });
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add a team member"
      footer={
        <>
          <Button variant="quiet" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => void submit()} aria-busy={busy || undefined}>
            {busy ? 'Adding' : 'Add member'}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-3"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="fl">
          Full name
          <input className="inp" value={name} maxLength={LIMITS.memberName} aria-invalid={nameMsg ? true : undefined} onChange={(e) => setName(e.target.value)} />
          <span className="text-[11px] font-normal text-muted">The first word becomes the short name.</span>
          {nameMsg ? (
            <span className="err" role="alert">
              {nameMsg}
            </span>
          ) : (
            field('name')
          )}
        </label>
        <label className="fl">
          Function
          <input className="inp" value={fn} maxLength={LIMITS.memberFunction} onChange={(e) => setFn(e.target.value)} placeholder="For example Off-page" />
        </label>
        <label className="fl">
          Work email (used to sign in)
          <input
            className="inp"
            type="email"
            value={email}
            maxLength={LIMITS.email}
            aria-invalid={(touched || emailTaken) && emailMsg ? true : undefined}
            onBlur={() => setTouched(true)}
            onChange={(e) => {
              setEmail(e.target.value);
              setErrors({});
            }}
          />
          {(touched || emailTaken || email.length >= LIMITS.email) && emailMsg ? (
            <span className="err" role="alert">
              {emailMsg}
            </span>
          ) : (
            field('email')
          )}
        </label>
        <p className="m-0 text-[11.5px] text-muted">Cadence makes a 12-character password. Show or copy it from the Login password column.</p>
        {errors.form && !errors.name && !errors.email ? (
          <span className="err" role="alert">
            {errors.form}
          </span>
        ) : null}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
