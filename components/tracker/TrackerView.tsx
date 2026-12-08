'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { StatusChip } from '@/components/ui/StatusChip';
import { useToast } from '@/components/ui/Toast';
import { useShell } from '@/components/shell/ShellContext';
import { loadTrackerGrid, setCellStatus } from '@/lib/actions/tracker';
import { useFreshOnShow } from '@/lib/hooks/useFreshOnShow';
import { gridSignature, shouldApplyFetched } from '@/lib/tracker/fresh';
import type { ActionResult } from '@/lib/actions/result';
import { DetailCache } from '@/lib/tracker/fetchDetail';
import { rememberClient } from '@/lib/lastClient';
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
  /** Filters from the URL (?status=Due&phase=2&owner=..&client=PXL-001&months=1&window=any, or ?filter=overdue from Today). */
  initialFilters?: Partial<TrackerFilters>;
}

/** What a drawer change does on the screen before the server answers. */
export type DetailPatch = (d: EntryDetail) => EntryDetail;
export type MutateCell = (
  fn: () => Promise<ActionResult<EntryDetail>>,
  optimistic?: DetailPatch,
) => Promise<ActionResult<EntryDetail> & { latest: boolean }>;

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

/** Writes the filters into the URL (QA item 24) so a reload or a shared link keeps them. */
function setFilterUrl(filters: TrackerFilters, grid: Grid) {
  const url = new URL(window.location.href);
  const put = (k: string, v: string | null) => (v === null ? url.searchParams.delete(k) : url.searchParams.set(k, v));
  url.searchParams.delete('filter');
  put('status', filters.status === 'All' ? null : filters.status);
  put('months', filters.monthChecks ? '1' : null);
  put('phase', filters.phaseSeq === null ? null : String(filters.phaseSeq));
  put('owner', filters.ownerId);
  const ci = filters.clientId === null ? undefined : grid.clientIndexById.get(filters.clientId);
  put('in', ci === undefined ? null : (grid.clients[ci]?.code ?? null));
  put('window', filters.window === 'any' ? 'any' : null);
  window.history.replaceState(window.history.state, '', url.toString());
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
export function TrackerView({ initial, team, initialCell, initialFilters }: TrackerViewProps) {
  const router = useRouter();
  const { toast } = useToast();
  const { actor, setTaskDrawerOpen } = useShell();
  const canEdit = can(actor, 'tracker.setStatus');
  const gridRef = useRef<TrackerGridHandle>(null);

  const [grid, setGrid] = useState<Grid>(() => buildGrid(initial));
  const [filters, setFilters] = useState<TrackerFilters>(() => ({ ...DEFAULT_FILTERS, ...initialFilters }));
  const firstFilters = useRef(true);
  useEffect(() => {
    if (firstFilters.current) {
      firstFilters.current = false;
      return;
    }
    setFilterUrl(filters, grid);
    // The grid only maps the client id to its code; a grid reload must not rewrite the URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);
  // Like v1.01 and the prototype: the first phase open, the rest collapsed.
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set(grid.phases.slice(1).map((p) => p.seq)));
  const [selected, setSelected] = useState<SelectedCell | null>(null);
  const [detail, setDetail] = useState<EntryDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const selectedRef = useRef<SelectedCell | null>(null);
  selectedRef.current = selected;
  const detailRef = useRef<EntryDetail | null>(null);
  detailRef.current = detail;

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

  // Stale-response guard (QA items 5 and 8). Every local change to a cell bumps its
  // sequence number; a server answer or a fetch that started before the newest
  // change is dropped, and Realtime echoes are ignored while a change is in flight.
  const cache = useRef(new DetailCache());
  const cellSeq = useRef(new Map<string, number>());
  const inflight = useRef(new Map<string, number>());
  const mutationEpoch = useRef(0);
  const latestGrid = useRef<Grid | null>(null);
  latestGrid.current = grid;
  // Fresh on return (back/forward, tab shown): refetch, then apply only if nothing local changed meanwhile.
  useFreshOnShow(async () => {
    const startEpoch = mutationEpoch.current;
    const res = await loadTrackerGrid();
    if (!res.ok) return;
    const next = buildGrid(res.data);
    const open = [...inflight.current.values()].reduce((n, v) => n + v, 0);
    if (!shouldApplyFetched({ startEpoch, epoch: mutationEpoch.current, inflight: open, currentSig: latestGrid.current ? gridSignature(latestGrid.current) : '', nextSig: gridSignature(next) })) return;
    setGrid(next);
  });
  const seqOf = (clientId: string, taskId: string) => cellSeq.current.get(DetailCache.key(clientId, taskId)) ?? 0;

  const fetchDetail = useCallback(
    async (clientId: string, taskId: string, opts: { quiet?: boolean } = {}) => {
      const startSeq = seqOf(clientId, taskId);
      const res = await cache.current.load(clientId, taskId);
      if (seqOf(clientId, taskId) !== startSeq) return;
      const sel = selectedRef.current;
      const isSelected = sel?.clientId === clientId && sel?.taskId === taskId;
      if (res.ok) {
        if (isSelected) setDetailError(null);
        applyDetail(res.data);
      } else if (isSelected && !opts.quiet) {
        setDetailError(res.error);
      }
      if (isSelected) setLoadingDetail(false);
    },
    [applyDetail],
  );

  const runCellChange = useCallback(
    async (
      clientId: string,
      taskId: string,
      fn: () => Promise<ActionResult<EntryDetail>>,
    ): Promise<ActionResult<EntryDetail> & { latest: boolean }> => {
      const k = DetailCache.key(clientId, taskId);
      const seq = (cellSeq.current.get(k) ?? 0) + 1;
      cellSeq.current.set(k, seq);
      mutationEpoch.current += 1;
      cache.current.drop(clientId, taskId);
      inflight.current.set(k, (inflight.current.get(k) ?? 0) + 1);
      let res: ActionResult<EntryDetail>;
      try {
        res = await fn();
      } catch {
        res = { ok: false, error: 'Could not reach the server. Check your connection and try again.' };
      } finally {
        inflight.current.set(k, Math.max(0, (inflight.current.get(k) ?? 1) - 1));
      }
      const latest = cellSeq.current.get(k) === seq;
      if (latest) {
        if (res.ok) {
          cache.current.put(res.data);
          applyDetail(res.data);
        } else {
          // Put the cell back to what the database holds.
          void fetchDetail(clientId, taskId, { quiet: true });
        }
      }
      return { ...res, latest };
    },
    [applyDetail, fetchDetail],
  );

  /** For the drawer: shows the change at once, then saves it. */
  const mutateSelected = useCallback<MutateCell>(
    async (fn, optimistic) => {
      const sel = selectedRef.current;
      if (!sel) return { ok: false, error: 'Open a task first.', latest: true };
      const d = detailRef.current;
      if (optimistic && d && d.client.id === sel.clientId && d.task.id === sel.taskId) {
        const next = optimistic(d);
        setDetail(next);
        setGrid((g) =>
          patchCell(g, sel.clientId, sel.taskId, { status: next.entry.status, visible: next.entry.clientVisible, proof: next.links.length > 0 }),
        );
      }
      return runCellChange(sel.clientId, sel.taskId, fn);
    },
    [runCellChange],
  );

  const prefetchTimer = useRef<number | null>(null);
  const prefetch = useCallback((clientId: string, taskId: string) => {
    if (prefetchTimer.current) window.clearTimeout(prefetchTimer.current);
    prefetchTimer.current = window.setTimeout(() => {
      if (!cache.current.get(clientId, taskId)) void cache.current.load(clientId, taskId);
    }, 90);
  }, []);
  useEffect(() => () => void (prefetchTimer.current && window.clearTimeout(prefetchTimer.current)), []);

  const openCell = useCallback(
    (clientId: string, taskId: string) => {
      const cur = selectedRef.current;
      if (cur && cur.clientId === clientId && cur.taskId === taskId) return;
      const next = { clientId, taskId };
      selectedRef.current = next;
      setSelected(next);
      const cached = cache.current.get(clientId, taskId);
      setDetail(cached);
      setDetailError(null);
      setLoadingDetail(!cached);
      const ci = grid.clientIndexById.get(clientId);
      const ti = grid.taskIndexById.get(taskId);
      const client = ci === undefined ? undefined : grid.clients[ci];
      const task = ti === undefined ? undefined : grid.tasks[ti];
      if (client && task) setUrl({ clientCode: client.code, taskCode: task.code });
      rememberClient(client?.code);
      // A cached copy shows at once; a fresh one replaces it a moment later.
      if (cached) cache.current.drop(clientId, taskId);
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
      setGrid((g) => patchCell(g, clientId, taskId, { status }));
      const sel = selectedRef.current;
      if (sel?.clientId === clientId && sel.taskId === taskId) {
        setDetail((d) => (d ? { ...d, entry: { ...d.entry, status } } : d));
      }
      void runCellChange(clientId, taskId, () => setCellStatus({ clientId, taskId, status })).then((res) => {
        if (!res.ok && res.latest) toast(res.error, { tone: 'error', duration: 6000 });
      });
    },
    [runCellChange, toast],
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
      detailTimer.current = window.setTimeout(() => {
        if ((inflight.current.get(DetailCache.key(sel.clientId, sel.taskId)) ?? 0) > 0) return;
        cache.current.drop(sel.clientId, sel.taskId);
        void fetchDetail(sel.clientId, sel.taskId, { quiet: true });
      }, 300);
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
          cache.current.drop(clientId, taskId);
          // Our own change is still saving: its answer is the truth, not this echo.
          if ((inflight.current.get(DetailCache.key(clientId, taskId)) ?? 0) > 0) return;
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
        onHoverCell={prefetch}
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
        onMutate={mutateSelected}
      />
    </>
  );
}
