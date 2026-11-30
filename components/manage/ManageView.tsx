'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Segmented } from '@/components/ui/Segmented';
import { Tabs } from '@/components/ui/Tabs';
import { Toggle } from '@/components/ui/Toggle';
import { useToast } from '@/components/ui/Toast';
import { AssignedProjectsPanel } from '@/components/weekly/AssignedProjectsPanel';
import type { ActionResult } from '@/lib/actions/result';
import {
  addTeamMember,
  insertClientBelow,
  insertFirstPhaseTask,
  insertTaskBelow,
  reorderRows,
  updateClientField,
  updateMemberField,
  updateTaskField,
  type IntegrationSummary,
} from '@/lib/actions/manage';
import { setAssignment } from '@/lib/actions/weekly';
import { channelName, getRealtimeClient } from '@/lib/supabase/client';
import { CLIENT_TYPES } from '@/lib/weekly/model';
import { IntegrationCards } from './IntegrationCards';
import { PasswordCell } from './PasswordCell';
import { SortableBody, SortableRow } from './SortableRows';

export interface ManageClient {
  id: string;
  code: string;
  name: string;
  type: string;
  newOld: 'New' | 'Old';
  onboarding: string;
  portalEmail: string;
  sheetUrl: string;
  driveUrl: string;
}
export interface ManageTask {
  id: string;
  code: string;
  phaseSeq: number;
  title: string;
  owner: string;
  when: string;
  start: number;
  end: number;
  visible: boolean;
}
export interface ManagePhase {
  seq: number;
  code: string;
  name: string;
}
export interface ManageMember {
  id: string;
  name: string;
  short: string;
  function: string;
  email: string;
  isAdmin: boolean;
  isLead: boolean;
  color: string | null;
}

type Tab = 'clients' | 'tasks' | 'team';

interface ManageViewProps {
  tab: Tab;
  clients: ManageClient[];
  tasks: ManageTask[];
  phases: ManagePhase[];
  team: ManageMember[];
  assignments: Array<{ clientId: string; userId: string }>;
  integrations: IntegrationSummary[];
}

/** Manage (spec 3.9): Clients, Tasks and Team, every cell editable in place, drag to reorder, "+" to insert. */
export function ManageView(props: ManageViewProps) {
  const router = useRouter();
  const { toast } = useToast();
  const [tab, setTab] = useState<Tab>(props.tab);
  const [clients, setClients] = useState(props.clients);
  const [tasks, setTasks] = useState(props.tasks);
  const [team, setTeam] = useState(props.team);
  const [assignments, setAssignments] = useState(props.assignments);
  const [phaseSeq, setPhaseSeq] = useState(props.phases[0]?.seq ?? 1);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [projectsFor, setProjectsFor] = useState<{ id: string; short: string } | null>(null);
  const [newMember, setNewMember] = useState<{ afterId: string | null } | null>(null);
  const [firstTaskOpen, setFirstTaskOpen] = useState(false);

  useEffect(() => setClients(props.clients), [props.clients]);
  useEffect(() => setTasks(props.tasks), [props.tasks]);
  useEffect(() => setTeam(props.team), [props.team]);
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

  async function save<T>(fn: () => Promise<ActionResult<T>>, success?: string): Promise<T | null> {
    const res = await fn();
    if (!res.ok) {
      toast(res.fieldErrors ? (Object.values(res.fieldErrors)[0] ?? res.error) : res.error, { tone: 'error', duration: 6000 });
      router.refresh();
      return null;
    }
    if (success) toast(success);
    return res.data;
  }

  // ---------------------------------------------------------------- clients
  const assignedTo = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const a of assignments) m.set(a.clientId, [...(m.get(a.clientId) ?? []), a.userId]);
    return m;
  }, [assignments]);
  const projectsOf = useCallback((userId: string) => assignments.filter((a) => a.userId === userId).map((a) => a.clientId), [assignments]);

  function editClient(c: ManageClient, field: keyof ManageClient, value: string) {
    if (c[field] === value) return;
    setClients((cs) => cs.map((x) => (x.id === c.id ? { ...x, [field]: value } : x)));
    const map = {
      name: 'name',
      type: 'client_type',
      newOld: 'status_new_old',
      onboarding: 'onboarding_date',
      portalEmail: 'portal_email',
      sheetUrl: 'sheet_url',
      driveUrl: 'drive_url',
    } as const;
    const f = map[field as keyof typeof map];
    void save(
      () => updateClientField({ id: c.id, field: f, value } as Parameters<typeof updateClientField>[0]),
      field === 'onboarding'
        ? `Saved · ${c.name} windows recomputed in the Tracker and Weekly tables`
        : `Saved · ${c.name} updated in Tracker, Weekly tables and Portal`,
    );
  }

  async function addClient(afterId: string | null) {
    const res = await save(() => insertClientBelow({ afterId }));
    if (!res) return;
    toast(`${res.code} added · now in the Tracker at the same position`);
    setHighlight(res.id);
    setFocusId(res.id);
    router.refresh();
  }

  async function toggleAssign(userId: string, clientId: string, on: boolean) {
    setAssignments((as) => (on ? [...as, { clientId, userId }] : as.filter((a) => !(a.clientId === clientId && a.userId === userId))));
    const who = team.find((m) => m.id === userId)?.short ?? '';
    const c = clients.find((x) => x.id === clientId)?.name ?? '';
    await save(
      () => setAssignment({ userId, clientId, assigned: on }),
      on ? `${c} assigned to ${who} · added to their weekly table` : `${c} removed from ${who}`,
    );
  }

  // ---------------------------------------------------------------- tasks
  const phaseTasks = useMemo(() => tasks.filter((t) => t.phaseSeq === phaseSeq), [tasks, phaseSeq]);

  function editTask(t: ManageTask, field: 'title' | 'owner' | 'when' | 'start' | 'end' | 'visible', value: string | number | boolean) {
    if (t[field] === value) return;
    setTasks((ts) => ts.map((x) => (x.id === t.id ? { ...x, [field]: value } : x)));
    const input =
      field === 'title'
        ? { id: t.id, field: 'title' as const, value: String(value) }
        : field === 'owner'
          ? { id: t.id, field: 'owner_label' as const, value: String(value) }
          : field === 'when'
            ? { id: t.id, field: 'when_rule' as const, value: String(value) }
            : field === 'visible'
              ? { id: t.id, field: 'client_visible' as const, value: Boolean(value) }
              : { id: t.id, field: field === 'start' ? ('offset_days' as const) : ('offset_end_days' as const), value: Number(value) };
    void save(() => updateTaskField(input), `Saved · ${t.code} updated in the Tracker and Weekly tables`);
  }

  async function addTask(afterId: string) {
    const res = await save(() => insertTaskBelow({ afterId }));
    if (!res) return;
    toast(`${res.code} added · new column in the Tracker for all ${clients.length} clients`);
    setHighlight(res.id);
    setFocusId(res.id);
    router.refresh();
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
    void save(
      () => reorderRows({ kind, ids: allIds, moved }),
      kind === 'team' ? 'Order saved · Weekly tables tabs follow it' : 'Order saved · the Tracker shows it now',
    );
  }

  // ---------------------------------------------------------------- team
  function editMember(m: ManageMember, field: 'name' | 'function' | 'email', value: string) {
    if (m[field] === value) return;
    setTeam((ms) => ms.map((x) => (x.id === m.id ? { ...x, [field]: value } : x)));
    const f = field === 'email' ? ('work_email' as const) : field;
    void save(() => updateMemberField({ id: m.id, field: f, value }), 'Saved · team member updated everywhere');
  }

  function flag(m: ManageMember, field: 'isLead' | 'isAdmin', value: boolean) {
    if (field === 'isAdmin' && !value && m.isAdmin && team.filter((x) => x.isAdmin).length <= 1) {
      toast('Cadence needs at least one Admin. Make someone else Admin first.', { tone: 'error' });
      return;
    }
    setTeam((ms) => ms.map((x) => (x.id === m.id ? { ...x, [field]: value } : x)));
    void save(
      () => updateMemberField({ id: m.id, field: field === 'isLead' ? 'is_lead' : 'is_admin', value }),
      field === 'isAdmin'
        ? value
          ? `${m.short} is now an Admin`
          : `${m.short} is no longer an Admin`
        : value
          ? `${m.short} is now a lead`
          : 'Lead removed',
    ).then(() => router.refresh());
  }

  const counts = { clients: clients.length, tasks: tasks.length, team: team.length };
  const addLabel =
    tab === 'tasks' && tasks.length === 0
      ? 'Add first phase & task'
      : { clients: '+ Add client', tasks: '+ Add task', team: '+ Add member' }[tab];

  return (
    <>
      <div className="page-head">
        <div>
          <h2 className="page-title">Manage</h2>
          <p className="page-sub">Only Admins can edit · every change is logged</p>
        </div>
        <div className="flex-1" />
        <Button
          variant="primary"
          onClick={() => {
            if (tab === 'clients') void addClient(null);
            else if (tab === 'tasks') {
              if (tasks.length === 0) setFirstTaskOpen(true);
              else {
                const last = phaseTasks.at(-1);
                if (last) void addTask(last.id);
              }
            } else setNewMember({ afterId: team.at(-1)?.id ?? null });
          }}
        >
          {addLabel}
        </Button>
      </div>
      <div className="info mb-3">
        <span>
          {tab === 'tasks' && tasks.length === 0 ? (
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
        <div className="tbl-wrap">
          <table className="tbl" id="mClients">
            <thead>
              <tr>
                <th className="dhh" aria-label="Reorder" />
                <th style={{ width: 80 }}>Client ID</th>
                <th>Client name</th>
                <th style={{ width: 140 }}>Onboarding</th>
                <th style={{ width: 92 }}>New / Old</th>
                <th style={{ width: 132 }}>Client type</th>
                <th style={{ width: 190 }}>Portal email</th>
                <th style={{ width: 300 }}>Assigned team</th>
              </tr>
            </thead>
            <SortableBody ids={clients.map((c) => c.id)} onReorder={(ids, moved, over) => reorder('clients', ids, moved, over)}>
              {clients.map((c) => {
                const on = assignedTo.get(c.id) ?? [];
                const members = team.filter((m) => !m.isAdmin);
                return (
                  <SortableRow
                    key={c.id}
                    id={c.id}
                    name={`${c.code} ${c.name}`}
                    highlight={highlight === c.id}
                    onInsert={() => void addClient(c.id)}
                  >
                    <td className="font-semibold">{c.code}</td>
                    <td>
                      <TextCell value={c.name} label={`Name of ${c.code}`} onSave={(v) => editClient(c, 'name', v)} />
                    </td>
                    <td>
                      <input
                        key={c.onboarding}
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
                      <TextCell
                        value={c.portalEmail}
                        label={`Portal email of ${c.name}`}
                        placeholder="owner@client.com"
                        onSave={(v) => editClient(c, 'portalEmail', v)}
                      />
                    </td>
                    <td>
                      <div className="achips">
                        {members
                          .filter((m) => on.includes(m.id))
                          .map((m) => (
                            <span key={m.id} className="achip">
                              {m.short}
                              <button
                                type="button"
                                aria-label={`Remove ${m.short} from ${c.name}`}
                                title="Remove"
                                onClick={() => void toggleAssign(m.id, c.id, false)}
                              >
                                <X size={11} aria-hidden="true" />
                              </button>
                            </span>
                          ))}
                        {members.some((m) => !on.includes(m.id)) ? (
                          <select
                            className="asel"
                            value=""
                            aria-label={`Assign a member to ${c.name}`}
                            onChange={(e) => e.target.value && void toggleAssign(e.target.value, c.id, true)}
                          >
                            <option value="">+ Assign member</option>
                            {members
                              .filter((m) => !on.includes(m.id))
                              .map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.short}
                                </option>
                              ))}
                          </select>
                        ) : null}
                      </div>
                    </td>
                  </SortableRow>
                );
              })}
            </SortableBody>
          </table>
        </div>
      ) : null}

      {tab === 'tasks' && tasks.length === 0 ? (
        <div className="empty">
          <p className="m-0">
            No phases or tasks yet. Add a phase code, a phase name and the first task. Each client then gets a Tracker cell for it.
          </p>
          <Button variant="primary" className="mt-3" onClick={() => setFirstTaskOpen(true)}>
            Add first phase & task
          </Button>
        </div>
      ) : null}

      {tab === 'tasks' && tasks.length > 0 ? (
        <>
          <div className="toolbar">
            <Segmented
              label="Phase"
              value={String(phaseSeq)}
              onChange={(v) => setPhaseSeq(Number(v))}
              options={props.phases.map((p) => ({
                value: String(p.seq),
                label: p.code,
                count: tasks.filter((t) => t.phaseSeq === p.seq).length,
                title: `${p.code} · ${p.name}`,
              }))}
            />
          </div>
          <div className="tbl-wrap">
            <table className="tbl" id="mTasks">
              <thead>
                <tr>
                  <th className="dhh" aria-label="Reorder" />
                  <th style={{ width: 40 }}>#</th>
                  <th style={{ width: 92 }}>Key</th>
                  <th>Task</th>
                  <th style={{ width: 170 }}>Owner</th>
                  <th style={{ width: 150 }}>When</th>
                  <th style={{ width: 70 }}>Start</th>
                  <th style={{ width: 70 }}>End</th>
                  <th style={{ width: 170 }}>Phase</th>
                  <th style={{ width: 70 }}>Portal</th>
                </tr>
              </thead>
              <SortableBody ids={phaseTasks.map((t) => t.id)} onReorder={(ids, moved, over) => reorder('tasks', ids, moved, over)}>
                {phaseTasks.map((t, i) => (
                  <SortableRow
                    key={t.id}
                    id={t.id}
                    name={`${t.code} ${t.title}`}
                    highlight={highlight === t.id}
                    onInsert={() => void addTask(t.id)}
                  >
                    <td className="text-muted">{i + 1}</td>
                    <td className="whitespace-nowrap font-semibold">{t.code}</td>
                    <td>
                      <TextCell value={t.title} label={`Title of ${t.code}`} onSave={(v) => editTask(t, 'title', v)} />
                    </td>
                    <td>
                      <TextCell value={t.owner} label={`Owner of ${t.code}`} onSave={(v) => editTask(t, 'owner', v)} />
                    </td>
                    <td>
                      <TextCell value={t.when} label={`When for ${t.code}`} onSave={(v) => editTask(t, 'when', v)} />
                    </td>
                    <td>
                      <NumberCell value={t.start} label={`Start day of ${t.code}`} onSave={(v) => editTask(t, 'start', v)} />
                    </td>
                    <td>
                      <NumberCell value={t.end} label={`End day of ${t.code}`} onSave={(v) => editTask(t, 'end', v)} />
                    </td>
                    <td>
                      <SelectCell
                        value={String(t.phaseSeq)}
                        options={props.phases.map((p) => String(p.seq))}
                        display={(v) => {
                          const p = props.phases.find((x) => String(x.seq) === v);
                          return p ? `${p.code} · ${p.name}` : v;
                        }}
                        label={`Phase of ${t.code}`}
                        onChange={(v) => {
                          setTasks((ts) => ts.map((x) => (x.id === t.id ? { ...x, phaseSeq: Number(v) } : x)));
                          void save(
                            () => updateTaskField({ id: t.id, field: 'phase_seq', value: Number(v) }),
                            `${t.code} moved to another phase`,
                          );
                        }}
                      />
                    </td>
                    <td>
                      <Toggle
                        checked={t.visible}
                        label={`Show ${t.code} on client portals by default`}
                        onChange={(v) => editTask(t, 'visible', v)}
                      />
                    </td>
                  </SortableRow>
                ))}
              </SortableBody>
            </table>
          </div>
        </>
      ) : null}

      {tab === 'team' ? (
        <>
          <div className="tbl-wrap">
            <table className="tbl" id="mTeam">
              <thead>
                <tr>
                  <th className="dhh" aria-label="Reorder" />
                  <th style={{ width: 190 }}>Name</th>
                  <th style={{ width: 120 }}>Function</th>
                  <th style={{ width: 200 }}>Work email</th>
                  <th style={{ width: 250 }}>Login password</th>
                  <th>Assigned projects</th>
                  <th style={{ width: 56 }}>Lead</th>
                  <th style={{ width: 60 }}>Admin</th>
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
                      onInsert={() => setNewMember({ afterId: m.id })}
                    >
                      <td className="font-semibold">
                        <div className="flex items-center gap-2">
                          <Avatar name={m.short} color={m.color} size="sm" />
                          <TextCell value={m.name} label={`Name of ${m.short}`} onSave={(v) => editMember(m, 'name', v)} />
                        </div>
                      </td>
                      <td>
                        <TextCell value={m.function} label={`Function of ${m.short}`} onSave={(v) => editMember(m, 'function', v)} />
                      </td>
                      <td>
                        <TextCell
                          value={m.email}
                          label={`Work email of ${m.short}`}
                          placeholder="name@pixelizt.com"
                          onSave={(v) => editMember(m, 'email', v)}
                        />
                      </td>
                      <td>
                        <PasswordCell userId={m.id} name={m.short} />
                      </td>
                      <td>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button size="sm" onClick={() => setProjectsFor({ id: m.id, short: m.short })}>
                            {projects.length} projects · View all
                          </Button>
                          <span className="text-[11.5px] text-muted">
                            {m.isAdmin && projects.length === clients.length
                              ? 'All clients (Admin)'
                              : names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2} more` : '')}
                          </span>
                        </div>
                      </td>
                      <td>
                        <Toggle checked={m.isLead} label={`${m.short} is a lead`} onChange={(v) => flag(m, 'isLead', v)} />
                      </td>
                      <td>
                        <Toggle checked={m.isAdmin} label={`${m.short} is an Admin`} onChange={(v) => flag(m, 'isAdmin', v)} />
                      </td>
                    </SortableRow>
                  );
                })}
              </SortableBody>
            </table>
          </div>
          <IntegrationCards initial={props.integrations} />
        </>
      ) : null}

      <FirstPhaseTaskModal
        open={firstTaskOpen}
        owners={[...new Set(team.map((m) => m.short))]}
        defaultOwner={team.find((m) => m.isAdmin)?.short ?? team[0]?.short ?? ''}
        onClose={() => setFirstTaskOpen(false)}
        onSave={async (input) => {
          const res = await insertFirstPhaseTask(input);
          if (!res.ok) return res;
          setFirstTaskOpen(false);
          setPhaseSeq(res.data.phaseSeq);
          setHighlight(res.data.id);
          setFocusId(res.data.id);
          toast(`${res.data.code} added in ${input.phaseCode.trim().toUpperCase()} · one Tracker cell per client`);
          router.refresh();
          return res;
        }}
      />
      <AssignedProjectsPanel member={projectsFor} onClose={() => setProjectsFor(null)} onChanged={() => router.refresh()} />
      <NewMemberModal
        open={newMember !== null}
        onClose={() => setNewMember(null)}
        onSave={async (v) => {
          const res = await addTeamMember({ ...v, afterId: newMember?.afterId ?? undefined });
          if (!res.ok) return res;
          setNewMember(null);
          setHighlight(res.data.id);
          toast(`${v.name} added · weekly table created. Their first password is ready under the eye icon.`);
          router.refresh();
          return res;
        }}
      />
    </>
  );
}

function TextCell({
  value,
  label,
  placeholder,
  onSave,
}: {
  value: string;
  label: string;
  placeholder?: string;
  onSave: (v: string) => void;
}) {
  return (
    <input
      key={value}
      className="cellin"
      defaultValue={value}
      aria-label={label}
      placeholder={placeholder}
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
  );
}

function NumberCell({ value, label, onSave }: { value: number; label: string; onSave: (v: number) => void }) {
  return (
    <input
      key={value}
      className="cellin"
      type="number"
      min={0}
      defaultValue={value}
      aria-label={label}
      onBlur={(e) => {
        const v = Number(e.target.value);
        if (Number.isInteger(v) && v >= 0 && v !== value) onSave(v);
        else e.target.value = String(value);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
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

function FirstPhaseTaskModal({
  open,
  owners,
  defaultOwner,
  onClose,
  onSave,
}: {
  open: boolean;
  owners: string[];
  defaultOwner: string;
  onClose: () => void;
  onSave: (v: { phaseCode: string; phaseName: string; title: string; ownerLabel: string }) => Promise<ActionResult<unknown>>;
}) {
  const [code, setCode] = useState('P1');
  const [name, setName] = useState('');
  const [title, setTitle] = useState('New task');
  const [owner, setOwner] = useState(defaultOwner);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setCode('P1');
    setName('');
    setTitle('New task');
    setOwner(defaultOwner);
    setErrors({});
  }, [open, defaultOwner]);
  async function submit() {
    setBusy(true);
    const res = await onSave({ phaseCode: code, phaseName: name, title, ownerLabel: owner });
    setBusy(false);
    if (!res.ok) setErrors({ form: res.error, ...(res.fieldErrors ?? {}) });
  }
  const field = (k: string): ReactNode => (errors[k] ? <span className="err">{errors[k]}</span> : null);
  const ready = code.trim() && name.trim() && title.trim() && owner && owners.length > 0;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add first phase & task"
      footer={
        <>
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy || !ready} onClick={() => void submit()}>
            {busy ? 'Adding' : 'Add phase & task'}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void submit();
        }}
      >
        {owners.length === 0 ? <p className="err mt-0">Add a team member first so the task has an owner.</p> : null}
        <label className="fl">
          Phase code
          <input className="inp" data-autofocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="P1" maxLength={8} />
          {field('phaseCode')}
        </label>
        <label className="fl">
          Phase name
          <input className="inp" value={name} onChange={(e) => setName(e.target.value)} placeholder="Onboarding" />
          {field('phaseName')}
        </label>
        <label className="fl">
          Task
          <input className="inp" value={title} onChange={(e) => setTitle(e.target.value)} />
          {field('title')}
        </label>
        <label className="fl">
          Owner
          <select className="inp" value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Owner">
            {owners.map((short) => (
              <option key={short} value={short}>
                {short}
              </option>
            ))}
          </select>
          {field('ownerLabel')}
        </label>
        <p className="m-0 text-[11.5px] text-muted">The when-rule starts as Day 1. Change it on the row after the task exists.</p>
        {errors.form && !errors.phaseCode && !errors.phaseName && !errors.title && !errors.ownerLabel ? (
          <span className="err">{errors.form}</span>
        ) : null}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function NewMemberModal({
  open,
  onClose,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (v: { name: string; function: string; email: string }) => Promise<ActionResult<unknown>>;
}) {
  const [name, setName] = useState('');
  const [fn, setFn] = useState('');
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setName('');
      setFn('');
      setEmail('');
      setErrors({});
    }
  }, [open]);
  async function submit() {
    setBusy(true);
    const res = await onSave({ name, function: fn, email });
    setBusy(false);
    if (!res.ok) setErrors({ form: res.error, ...(res.fieldErrors ?? {}) });
  }
  const field = (k: string): ReactNode => (errors[k] ? <span className="err">{errors[k]}</span> : null);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add a team member"
      footer={
        <>
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy || !name.trim() || !email.trim()} onClick={() => void submit()}>
            {busy ? 'Adding' : 'Add member'}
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
        <label className="fl">
          Full name
          <input
            className="inp"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="First name is used as the short name"
          />
          {field('name')}
        </label>
        <label className="fl">
          Function
          <input className="inp" value={fn} onChange={(e) => setFn(e.target.value)} placeholder="For example Off-page" />
        </label>
        <label className="fl">
          Work email (used to sign in)
          <input className="inp" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          {field('email')}
        </label>
        <p className="text-[11.5px] text-muted">Cadence makes a 12-character password. Show or copy it from the Login password column.</p>
        {errors.form && !errors.name && !errors.email ? <span className="err">{errors.form}</span> : null}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
