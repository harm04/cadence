'use client';

import { useRef } from 'react';
import { ActiveMark } from './ActiveMark';
import { cx } from './cx';

export type SegmentDot = 'done' | 'due' | 'na' | 'empty' | 'late';

export interface SegmentOption<V extends string> {
  value: V;
  label: string;
  /** Live count shown after the label (always computed from data). */
  count?: number;
  dot?: SegmentDot;
  disabled?: boolean;
  title?: string;
}

export interface SegmentedProps<V extends string> {
  options: ReadonlyArray<SegmentOption<V>>;
  value: V;
  onChange: (value: V) => void;
  label: string;
  className?: string;
}

/** Joined filter buttons (Tracker status filter, All / Assigned / Not assigned). */
export function Segmented<V extends string>({ options, value, onChange, label, className }: SegmentedProps<V>) {
  const ref = useRef<HTMLDivElement>(null);
  const watch = options.map((o) => `${o.value}:${o.label}:${o.count ?? ''}:${o.value === value}`).join('|');
  return (
    <div ref={ref} role="group" aria-label={label} className={cx('fseg', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          disabled={o.disabled}
          title={o.title}
          onClick={() => onChange(o.value)}
        >
          {o.dot ? <i className={`sd d-${o.dot}`} aria-hidden="true" /> : null}
          {o.label}
          {o.count !== undefined ? <span className="n">{o.count.toLocaleString('en-IN')}</span> : null}
        </button>
      ))}
      <ActiveMark rootRef={ref} selector='[aria-pressed="true"]' watch={watch} axis="x" className="seg-mark" />
    </div>
  );
}
