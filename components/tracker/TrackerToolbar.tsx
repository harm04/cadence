'use client';

import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Segmented, type SegmentOption } from '@/components/ui/Segmented';
import { allCount, type Grid, type StatusCounts, type StatusFilter, type TrackerFilters } from '@/lib/tracker/model';

export interface TeamOption {
  id: string;
  short: string;
  color: string | null;
}

interface TrackerToolbarProps {
  grid: Grid;
  team: TeamOption[];
  filters: TrackerFilters;
  counts: StatusCounts;
  monthCheckCount: number;
  allExpanded: boolean;
  onChange: (patch: Partial<TrackerFilters>) => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
}

function FilterSelect({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  children: ReactNode;
}) {
  return (
    <label className="fsel">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {children}
      </select>
      <ChevronDown size={11} strokeWidth={2.4} aria-hidden="true" />
    </label>
  );
}

/** Filters above the grid (spec 2.5). Every count is computed from the grid data. */
export function TrackerToolbar({
  grid,
  team,
  filters,
  counts,
  monthCheckCount,
  allExpanded,
  onChange,
  onExpandAll,
  onCollapseAll,
}: TrackerToolbarProps) {
  const options: SegmentOption<StatusFilter>[] = [
    { value: 'All', label: 'All', count: allCount(counts), title: 'Every cell in view: Done, Due, NA and Not marked' },
    { value: 'Done', label: 'Done', count: counts.Done, dot: 'done' },
    { value: 'Due', label: 'Due', count: counts.Due, dot: 'due' },
    { value: 'NA', label: 'NA', count: counts.NA, dot: 'na' },
    { value: 'Empty', label: 'Not marked', count: counts.Empty, dot: 'empty' },
    { value: 'Overdue', label: 'Overdue', count: counts.Overdue, dot: 'late' },
  ];
  return (
    <div className="toolbar">
      <Segmented label="Filter by status" options={options} value={filters.status} onChange={(status) => onChange({ status })} />
      <button
        type="button"
        className="fbtn"
        aria-pressed={filters.monthChecks}
        onClick={() => onChange({ monthChecks: !filters.monthChecks })}
        title="Clients in their 3rd, 6th, 9th or 12th month, or 14 days or less from it"
      >
        3/6/9/12-month checks<span className="n">{monthCheckCount}</span>
      </button>
      <div className="flex-1" />
      <FilterSelect
        label="Phase"
        value={filters.phaseSeq === null ? '' : String(filters.phaseSeq)}
        onChange={(v) => onChange({ phaseSeq: v === '' ? null : Number(v) })}
      >
        <option value="">All {grid.phases.length}</option>
        {grid.phases.map((p) => (
          <option key={p.seq} value={p.seq}>
            {p.label}
          </option>
        ))}
      </FilterSelect>
      <FilterSelect label="Owner" value={filters.ownerId ?? ''} onChange={(v) => onChange({ ownerId: v === '' ? null : v })}>
        <option value="">Everyone</option>
        {team.map((m) => (
          <option key={m.id} value={m.id}>
            {m.short}
          </option>
        ))}
      </FilterSelect>
      <FilterSelect label="Client" value={filters.clientId ?? ''} onChange={(v) => onChange({ clientId: v === '' ? null : v })}>
        <option value="">All {grid.clients.length}</option>
        {grid.clients.map((c) => (
          <option key={c.id} value={c.id}>
            {c.code} · {c.name}
          </option>
        ))}
      </FilterSelect>
      <FilterSelect label="Window" value={filters.window} onChange={(v) => onChange({ window: v === 'any' ? 'any' : '14' })}>
        <option value="14">{'≤ 14 days'}</option>
        <option value="any">Any date</option>
      </FilterSelect>
      <button type="button" className="fbtn" onClick={allExpanded ? onCollapseAll : onExpandAll}>
        {allExpanded ? 'Collapse all phases' : 'Expand all phases'}
      </button>
    </div>
  );
}
