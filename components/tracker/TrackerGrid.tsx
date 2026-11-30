'use client';

import { forwardRef, memo, useCallback, useImperativeHandle, useMemo, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { StatusChip } from '@/components/ui/StatusChip';
import { StatusSelect } from '@/components/ui/StatusSelect';
import { cx } from '@/components/ui/cx';
import { formatDay, formatWindow } from '@/lib/domain/dates';
import { STATUS_OPTIONS } from '@/lib/status';
import {
  HEADER_H,
  HEADER_ROWS,
  LEFT_COL,
  ROW_H,
  cellWindow,
  clientProgress,
  isDimmed,
  monthBadge,
  type CellStatus,
  type Grid,
  type GridClient,
  type GridColumn,
  type TrackerFilters,
} from '@/lib/tracker/model';
import { clientMonth } from '@/lib/domain/dates';

export interface SelectedCell {
  clientId: string;
  taskId: string;
}

export interface TrackerGridHandle {
  /** Scrolls so the given cell is visible (used by deep links). */
  scrollToCell: (clientId: string, taskId: string) => void;
}

interface TrackerGridProps {
  grid: Grid;
  rows: GridClient[];
  columns: GridColumn[];
  filters: TrackerFilters;
  selected: SelectedCell | null;
  canEdit: boolean;
  onOpenCell: (clientId: string, taskId: string) => void;
  /** Hovering a cell prefetches its drawer. */
  onHoverCell?: (clientId: string, taskId: string) => void;
  onSetStatus: (clientId: string, taskId: string, status: CellStatus) => void;
  onTogglePhase: (phaseSeq: number) => void;
  onOpenClient: (code: string) => void;
}

/**
 * Virtualized Tracker grid (spec 2.5). Rows and columns are both virtualized,
 * so only the cells in view are in the DOM. The 168px client column and the
 * four header rows stay put while the grid scrolls.
 */
export const TrackerGrid = forwardRef<TrackerGridHandle, TrackerGridProps>(function TrackerGrid(
  { grid, rows, columns, filters, selected, canEdit, onOpenCell, onHoverCell, onSetStatus, onTogglePhase, onOpenClient },
  ref,
) {
  const scrollRef = useRef<HTMLDivElement>(null);

  const colVirtualizer = useVirtualizer({
    horizontal: true,
    count: columns.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => columns[i]?.width ?? 120,
    overscan: 4,
    paddingStart: LEFT_COL,
    scrollPaddingStart: LEFT_COL,
  });
  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_H,
    overscan: 6,
    paddingStart: HEADER_H,
    scrollPaddingStart: HEADER_H,
  });

  // Column widths change when phases collapse: tell the virtualizer.
  const colKey = useMemo(() => columns.map((c) => (c.kind === 'task' ? c.taskIndex : `p${c.phaseSeq}`)).join(','), [columns]);
  const lastColKey = useRef(colKey);
  if (lastColKey.current !== colKey) {
    lastColKey.current = colKey;
    colVirtualizer.measure();
  }

  useImperativeHandle(
    ref,
    () => ({
      scrollToCell(clientId, taskId) {
        const r = rows.findIndex((c) => c.id === clientId);
        const ti = grid.taskIndexById.get(taskId);
        const c = columns.findIndex((col) =>
          col.kind === 'task' ? col.taskIndex === ti : grid.phases.find((p) => p.seq === col.phaseSeq)?.taskIndexes.includes(ti ?? -1),
        );
        if (r >= 0) rowVirtualizer.scrollToIndex(r, { align: 'center' });
        // Start alignment keeps the cell left of the task drawer.
        if (c >= 0) colVirtualizer.scrollToIndex(Math.max(0, c - 1), { align: 'start' });
      },
    }),
    [rows, columns, grid, rowVirtualizer, colVirtualizer],
  );

  const totalWidth = colVirtualizer.getTotalSize();
  const totalHeight = rowVirtualizer.getTotalSize();
  const vCols = colVirtualizer.getVirtualItems();
  const vRows = rowVirtualizer.getVirtualItems();

  // Phase bands over the visible task columns.
  const bands = useMemo(() => {
    const out: Array<{ seq: number; start: number; end: number }> = [];
    for (const v of vCols) {
      const col = columns[v.index];
      if (!col || col.kind !== 'task') continue;
      const last = out[out.length - 1];
      if (last && last.seq === col.phaseSeq && Math.abs(last.end - v.start) < 0.5) last.end = v.end;
      else out.push({ seq: col.phaseSeq, start: v.start, end: v.end });
    }
    // Stretch each band to its phase's full width so the label stays readable.
    return out.map((b) => {
      const idxs = columns.map((c, i) => (c.kind === 'task' && c.phaseSeq === b.seq ? i : -1)).filter((i) => i >= 0);
      const first = idxs[0] ?? 0;
      const lastIdx = idxs[idxs.length - 1] ?? first;
      const start = LEFT_COL + columns.slice(0, first).reduce((s, c) => s + c.width, 0);
      const end = start + columns.slice(first, lastIdx + 1).reduce((s, c) => s + c.width, 0);
      return { seq: b.seq, start, end };
    });
  }, [vCols, columns]);
  const uniqueBands = bands.filter((b, i) => bands.findIndex((x) => x.seq === b.seq) === i);

  const phaseBySeq = useMemo(() => new Map(grid.phases.map((p) => [p.seq, p])), [grid.phases]);

  if (rows.length === 0) {
    return (
      <div className="trk-wrap">
        <div className="trk-empty">No clients match these filters.</div>
      </div>
    );
  }

  return (
    <div className="trk-wrap">
      <div
        ref={scrollRef}
        className="trk-scroll"
        role="grid"
        aria-label="Tracker"
        aria-rowcount={rows.length + 4}
        aria-colcount={columns.length + 1}
      >
        <div className="trk-inner" style={{ width: totalWidth, height: totalHeight }}>
          <div className="trk-head" style={{ width: totalWidth, height: HEADER_H }} role="rowgroup">
            <div className="trk-corner" style={{ height: HEADER_H }}>
              Client · ID · Onboarding
            </div>
            {uniqueBands.map((b) => {
              const p = phaseBySeq.get(b.seq);
              if (!p) return null;
              return (
                <div key={`band-${b.seq}`} className="trk-h trk-ph" style={{ left: b.start, width: b.end - b.start }}>
                  <button type="button" className="ph-t" aria-expanded="true" onClick={() => onTogglePhase(p.seq)}>
                    {'▾'} {p.label} <span className="cnt">· {p.taskIndexes.length} tasks</span>
                  </button>
                </div>
              );
            })}
            {vCols.map((v) => {
              const col = columns[v.index];
              if (!col) return null;
              if (col.kind === 'phase') {
                const p = phaseBySeq.get(col.phaseSeq);
                return (
                  <button
                    type="button"
                    key={`ph-${col.phaseSeq}`}
                    className="trk-h trk-colh"
                    style={{ left: v.start, width: v.size }}
                    aria-expanded="false"
                    aria-label={`${p?.label ?? ''}, ${p?.taskIndexes.length ?? 0} tasks, expand`}
                    title={`${p?.label ?? ''} · click to expand`}
                    onClick={() => onTogglePhase(col.phaseSeq)}
                  >
                    <div className="vt">
                      {p?.short} · {p?.taskIndexes.length} {'▸'}
                    </div>
                  </button>
                );
              }
              const t = grid.tasks[col.taskIndex];
              if (!t) return null;
              return (
                <div key={`h-${t.id}`} role="columnheader">
                  <div className="trk-h trk-ow" style={{ left: v.start, width: v.size, top: HEADER_ROWS.phase }} title={t.owner}>
                    {t.owner}
                  </div>
                  <div className="trk-h trk-ti" style={{ left: v.start, width: v.size }} title={`${t.code} · ${t.title}`}>
                    {t.title}
                  </div>
                  <div className="trk-h trk-wh" style={{ left: v.start, width: v.size }} title={t.when}>
                    {t.when}
                  </div>
                </div>
              );
            })}
          </div>

          {vRows.map((vr) => {
            const client = rows[vr.index];
            if (!client) return null;
            return (
              <Row
                key={client.id}
                top={vr.start}
                even={vr.index % 2 === 1}
                width={totalWidth}
                client={client}
                grid={grid}
                columns={columns}
                vCols={vCols}
                filters={filters}
                selectedTaskId={selected && selected.clientId === client.id ? selected.taskId : null}
                canEdit={canEdit}
                onOpenCell={onOpenCell}
                onHoverCell={onHoverCell}
                onSetStatus={onSetStatus}
                onOpenClient={onOpenClient}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
});

interface RowProps {
  top: number;
  even: boolean;
  width: number;
  client: GridClient;
  grid: Grid;
  columns: GridColumn[];
  vCols: Array<{ index: number; start: number; size: number }>;
  filters: TrackerFilters;
  selectedTaskId: string | null;
  canEdit: boolean;
  onOpenCell: (clientId: string, taskId: string) => void;
  /** Hovering a cell prefetches its drawer. */
  onHoverCell?: (clientId: string, taskId: string) => void;
  onSetStatus: (clientId: string, taskId: string, status: CellStatus) => void;
  onOpenClient: (code: string) => void;
}

const Row = memo(function Row({
  top,
  even,
  width,
  client,
  grid,
  columns,
  vCols,
  filters,
  selectedTaskId,
  canEdit,
  onOpenCell,
  onHoverCell,
  onSetStatus,
  onOpenClient,
}: RowProps) {
  const badge = monthBadge(client.onboarding, grid.today);
  const progress = clientProgress(client, grid.tasks, grid.today);
  const month = Math.max(1, clientMonth(client.onboarding, grid.today));

  const open = useCallback(
    (e: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>, taskId: string) => {
      if ((e.target as HTMLElement).closest('select')) return;
      onOpenCell(client.id, taskId);
    },
    [client.id, onOpenCell],
  );

  return (
    <div className={cx('trk-row', even && 'even')} style={{ top, width }} role="row">
      <div className="trk-lc" role="rowheader">
        <button type="button" className="cn" title={client.name} onClick={() => onOpenClient(client.code)}>
          {client.name}
        </button>
        <div className="cm">
          {client.code} · {formatDay(client.onboarding, false)} · M{month}
          {badge ? <span className={cx('mbadge', badge.kind === 'month' ? `m${badge.month}` : 'mw')}>{badge.label}</span> : null}
        </div>
        <div
          className="prog"
          role="progressbar"
          aria-label={`${client.name} progress`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
        >
          <i style={{ width: `${progress * 100}%` }} />
        </div>
      </div>
      {vCols.map((v) => {
        const col = columns[v.index];
        if (!col) return null;
        if (col.kind === 'phase') {
          const phase = grid.phases.find((p) => p.seq === col.phaseSeq);
          const total = phase?.taskIndexes.length ?? 0;
          const done = phase?.taskIndexes.filter((i) => client.statuses[i] === 'Done').length ?? 0;
          return (
            <div
              key={`p${col.phaseSeq}`}
              className="trk-col"
              style={{ left: v.start, width: v.size }}
              title={`${done}/${total} done`}
              role="gridcell"
            >
              <div className="vb">
                <i style={{ height: `${total ? (done / total) * 100 : 0}%` }} />
              </div>
              {done}
            </div>
          );
        }
        const task = grid.tasks[col.taskIndex];
        if (!task) return null;
        const status = client.statuses[col.taskIndex] ?? null;
        const { start, end } = cellWindow(client, task);
        const dim = isDimmed(grid, client, col.taskIndex, filters);
        const sel = selectedTaskId === task.id;
        return (
          <div
            key={task.id}
            role="gridcell"
            tabIndex={0}
            aria-selected={sel}
            aria-label={`${client.code} ${task.code} ${task.title}: ${status ?? 'not marked'}`}
            className={cx('trk-cell', sel && 'sel', dim && 'dim')}
            style={{ left: v.start, width: v.size }}
            onClick={(e) => open(e, task.id)}
            onPointerEnter={onHoverCell ? () => onHoverCell(client.id, task.id) : undefined}
            onFocus={onHoverCell ? () => onHoverCell(client.id, task.id) : undefined}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                open(e, task.id);
              }
            }}
          >
            <div className="dt">{formatWindow(start, end)}</div>
            <span className="ind">
              {canEdit ? (
                <StatusSelect
                  value={status}
                  options={STATUS_OPTIONS.tracker}
                  label={`Tracker status for ${client.code} ${task.code}`}
                  onChange={(v) => onSetStatus(client.id, task.id, v as CellStatus)}
                  onClick={(e) => e.stopPropagation()}
                  tabIndex={-1}
                />
              ) : (
                <StatusChip value={status} />
              )}
              {client.proof[col.taskIndex] ? <span className="pf" title="Proof attached" /> : null}
            </span>
          </div>
        );
      })}
    </div>
  );
});
