'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { StatusChip } from '@/components/ui/StatusChip';
import { useToast } from '@/components/ui/Toast';
import { useShell } from '@/components/shell/ShellContext';
import { getEntryDetail, loadTrackerGrid, setCellStatus } from '@/lib/actions/tracker';
import { can } from '@/lib/auth/permissions';
import { channelName, getRealtimeClient } from '@/lib/supabase/client';
import type { EntryDetail } from '@/lib/tracker/detail';
import {
  DEFAULT_FILTERS,
  buildColumns,
  buildGrid,
  monthBadge,
  statusCounts,
  visibleClients,
  type CellStatus,
  type Grid,
  type GridClient,
  type RawGrid,
  type TrackerFilters,
} from '@/lib/tracker/model';
import { TaskDrawer } from './TaskDrawer';
import { TrackerGrid, type SelectedCell, type TrackerGridHandle } from './TrackerGrid';
import { TrackerToolbar, type TeamOption } from './TrackerToolbar';

interface TrackerViewProps {
  initial: RawGrid;
  team: TeamOption[];
  /**
   * Deep link from ?client=PXL-024&task=TASK-046 (chat cards, Today) opens that
   * cell's drawer. ?task=TASK-046 alone (search) scrolls to that task's column.
   */
  initialCell: { clientCode: string | null; taskCode: string } | null;
  /** ?filter=overdue from Today. */
  initialStatus?: 'Overdue' | null;
}

/** Patches one cell of the grid without rebuilding the rest. */
function patchCell(grid: Grid, clientId: string, taskId: string, patch: { status?: CellStatus; proof?: boolean; visible?: boolean }): Grid {
  const ci = grid.clientIndexById.get(clientId);
  const ti = grid.taskIndexById.get(taskId);
  if (ci === undefined || ti === undefined) return grid;
  const old = grid.clients[ci];
  if (!old) return grid;
  const next: GridClient = { ...old };
  if (patch.status !== undefined && old.statuses[ti] !== patch.status) {
    next.statuses = old.statuses.slice();
    next.statuses[ti] = patch.status;
  }
  if (patch.proof !== undefined && old.proof[ti] !== patch.proof) {
    next.proof = old.proof.slice();
    next.proof[ti] = patch.proof;
  }
  if (patch.visible !== undefined && old.visible[ti] !== patch.visible) {
    next.visible = old.visible.slice();
    next.visible[ti] = patch.visible;
  }
  if (next.statuses === old.statuses && next.proof === old.proof && next.visible === old.visible) return grid;
  const clients = grid.clients.slice();
  clients[ci] = next;
  return { ...grid, clients };
}

function setUrl(cell: { clientCode: string; taskCode: string } | null) {
  const url = new URL(window.location.href);
  if (cell) {
    url.searchParams.set('client', cell.clientCode);
    url.searchParams.set('task', cell.taskCode);
  } else {
    url.searchParams.delete('client');
    url.searchParams.delete('task');
  }
  window.history.replaceState(window.history.state, '', url.toString());
}

/** Tracker page (spec 2.5, 2.6, 3.2): filters, virtualized grid, legend and the task drawer. */
export function TrackerView({ initial, team, initialCell, initialStatus = null }: TrackerViewProps) {
  const router = useRouter();
  const { toast } = useToast();
  const { actor, setTaskDrawerOpen } = useShell();
  const canEdit = can(actor, 'tracker.setStatus');
  const gridRef = useRef<TrackerGridHandle>(null);

  const [grid, setGrid] = useState<Grid>(() => buildGrid(initial));
  const [filters, setFilters] = useState<TrackerFilters>(
    initialStatus ? { ...DEFAULT_FILTERS, status: initialStatus, window: 'any' } : DEFAULT_FILTERS,
  );
  // Like v1.01 and the prototype: the first phase open, the rest collapsed.
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set(grid.phases.slice(1).map((p) => p.seq)));
  const [selected, setSelected] = useState<SelectedCell | null>(null);
  const [detail, setDetail] = useState<EntryDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const selectedRef = useRef<SelectedCell | null>(null);
  selectedRef.current = selected;

  const rows = useMemo(() => visibleClients(grid, filters), [grid, filters]);
  const columns = useMemo(() => buildColumns(grid, collapsed, filters.phaseSeq), [grid, collapsed, filters.phaseSeq]);
  const counts = useMemo(() => statusCounts(grid, rows, filters), [grid, rows, filters]);
  const monthCheckCount = useMemo(() => grid.clients.filter((c) => monthBadge(c.onboarding, grid.today) !== null).length, [grid]);
  const allExpanded = grid.phases.every((p) => !collapsed.has(p.seq));

  /** Applies fresh drawer data to the drawer and to the matching grid cell. */
  const applyDetail = useCallback((d: EntryDetail) => {
    setGrid((g) =>
      patchCell(g, d.client.id, d.task.id, {
        status: d.entry.status,
        proof: d.links.length > 0,
        visible: d.entry.clientVisible,
      }),
    );
    const sel = selectedRef.current;
    if (sel && sel.clientId === d.client.id && sel.taskId === d.task.id) setDetail(d);
  }, []);

  const fetchDetail = useCallback(
    async (clientId: string, taskId: string) => {
      const res = await getEntryDetail({ clientId, taskId });
      const sel = selectedRef.current;
      if (!sel || sel.clientId !== clientId || sel.taskId !== taskId) return;
      if (res.ok) {
        setDetailError(null);
        applyDetail(res.data);
      } else {
        setDetailError(res.error);
      }
      setLoadingDetail(false);
    },
    [applyDetail],
  );

  const openCell = useCallback(
    (clientId: string, taskId: string) => {
      const cur = selectedRef.current;
      if (cur && cur.clientId === clientId && cur.taskId === taskId) return;
      const next = { clientId, taskId };
      selectedRef.current = next;
      setSelected(next);
      setDetail(null);
      setDetailError(null);
      setLoadingDetail(true);
      const ci = grid.clientIndexById.get(clientId);
      const ti = grid.taskIndexById.get(taskId);
      const client = ci === undefined ? undefined : grid.clients[ci];
      const task = ti === undefined ? undefined : grid.tasks[ti];
      if (client && task) setUrl({ clientCode: client.code, taskCode: task.code });
      void fetchDetail(clientId, taskId);
    },
    [grid, fetchDetail],
  );

  const closeDrawer = useCallback(() => {
    selectedRef.current = null;
    setSelected(null);
    setDetailError(null);
    setUrl(null);
  }, []);

  useEffect(() => {
    setTaskDrawerOpen(selected !== null);
  }, [selected, setTaskDrawerOpen]);
  useEffect(() => () => setTaskDrawerOpen(false), [setTaskDrawerOpen]);

  // Deep link: open the cell named in the URL once, and scroll it into view.
  const deepLinked = useRef(false);
  useEffect(() => {
    if (deepLinked.current || !initialCell) return;
    deepLinked.current = true;
    const client = initialCell.clientCode ? grid.clients.find((c) => c.code === initialCell.clientCode) : grid.clients[0];
    const task = grid.tasks.find((t) => t.code === initialCell.taskCode);
    if (!client || !task) {
      toast('That task link is no longer valid.', { tone: 'error' });
      return;
    }
    setCollapsed((c) => {
      if (!c.has(task.phaseSeq)) return c;
      const n = new Set(c);
      n.delete(task.phaseSeq);
      return n;
    });
    if (initialCell.clientCode) openCell(client.id, task.id);
    window.setTimeout(() => gridRef.current?.scrollToCell(client.id, task.id), 50);
  }, [initialCell, grid, openCell, toast]);

  const onSetStatus = useCallback(
    (clientId: string, taskId: string, status: CellStatus) => {
      const ci = grid.clientIndexById.get(clientId);
      const ti = grid.taskIndexById.get(taskId);
      const before = ci === undefined || ti === undefined ? null : (grid.clients[ci]?.statuses[ti] ?? null);
      setGrid((g) => patchCell(g, clientId, taskId, { status }));
      void setCellStatus({ clientId, taskId, status }).then((res) => {
        if (res.ok) applyDetail(res.data);
        else {
          setGrid((g) => patchCell(g, clientId, taskId, { status: before }));
          toast(res.error, { tone: 'error', duration: 6000 });
        }
      });
    },
    [grid, applyDetail, toast],
  );

  // Realtime (spec 0.7): status changes patch one cell; proof link changes reload the grid.
  const reloadTimer = useRef<number | null>(null);
  const detailTimer = useRef<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | null = null;

    function refreshDetailSoon() {
      const sel = selectedRef.current;
      if (!sel) return;
      if (detailTimer.current) window.clearTimeout(detailTimer.current);
      detailTimer.current = window.setTimeout(() => void fetchDetail(sel.clientId, sel.taskId), 400);
    }
    function reloadGridSoon() {
      if (reloadTimer.current) window.clearTimeout(reloadTimer.current);
      reloadTimer.current = window.setTimeout(() => {
        void loadTrackerGrid().then((res) => {
          if (res.ok) setGrid(buildGrid(res.data));
        });
      }, 800);
    }

    void getRealtimeClient().then((supabase) => {
      if (!supabase || cancelled) return;
      const channel = supabase
        .channel(channelName('tracker-grid'))
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'tracker_entries' }, (payload) => {
          const row = payload.new as {
            client_id?: string;
            task_id?: string;
            status?: CellStatus;
            client_visible?: boolean;
          };
          if (!row.client_id || !row.task_id) return;
          const clientId = row.client_id;
          const taskId = row.task_id;
          setGrid((g) =>
            patchCell(g, clientId, taskId, {
              status: row.status ?? null,
              visible: row.client_visible,
            }),
          );
          const sel = selectedRef.current;
          if (sel && sel.clientId === clientId && sel.taskId === taskId) refreshDetailSoon();
        })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'tracker_entries' }, reloadGridSoon)
        // Manage changes (rename, reorder, onboarding date, new task) reload the grid once. This also
        // covers cell events Realtime drops when one change rewrites hundreds of rows at once.
        .on('postgres_changes', { event: '*', schema: 'public', table: 'clients' }, reloadGridSoon)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks_master' }, reloadGridSoon)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'evidence_links' }, () => {
          reloadGridSoon();
          refreshDetailSoon();
        })
        .subscribe();
      cleanup = () => void supabase.removeChannel(channel);
    });
    return () => {
      cancelled = true;
      if (reloadTimer.current) window.clearTimeout(reloadTimer.current);
      if (detailTimer.current) window.clearTimeout(detailTimer.current);
      cleanup?.();
    };
  }, [fetchDetail]);

  const togglePhase = useCallback((seq: number) => {
    setCollapsed((c) => {
      const n = new Set(c);
      if (n.has(seq)) n.delete(seq);
      else n.add(seq);
      return n;
    });
  }, []);

  return (
    <>
      <TrackerToolbar
        grid={grid}
        team={team}
        filters={filters}
        counts={counts}
        monthCheckCount={monthCheckCount}
        allExpanded={allExpanded}
        onChange={(patch) => setFilters((f) => ({ ...f, ...patch }))}
        onExpandAll={() => setCollapsed(new Set())}
        onCollapseAll={() => setCollapsed(new Set(grid.phases.map((p) => p.seq)))}
      />
      <TrackerGrid
        ref={gridRef}
        grid={grid}
        rows={rows}
        columns={columns}
        filters={filters}
        selected={selected}
        canEdit={canEdit}
        onOpenCell={openCell}
        onSetStatus={onSetStatus}
        onTogglePhase={togglePhase}
        onOpenClient={(code) => router.push(`/clients/${code}`)}
      />
      <div className="legend">
        <span>
          <StatusChip value="Done" /> approved
        </span>
        <span>
          <StatusChip value="Due" /> to do / not approved
        </span>
        <span>
          <StatusChip value="NA" /> not needed
        </span>
        <span>
          <StatusChip value={null} /> not marked
        </span>
        <span>
          <span className="mbadge m3">3rd</span> <span className="mbadge m6">6th</span> <span className="mbadge m9">9th</span>{' '}
          <span className="mbadge m12">12th</span> month
        </span>
        <span>
          <span className="pfdot" aria-hidden="true" /> proof attached
        </span>
      </div>
      <TaskDrawer
        open={selected !== null}
        detail={detail}
        loading={loadingDetail}
        error={detailError}
        onClose={closeDrawer}
        onChanged={applyDetail}
      />
    </>
  );
}
