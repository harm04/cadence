'use client';

import type { ChangeEvent, SelectHTMLAttributes } from 'react';
import { statusClass, type StatusOption } from '@/lib/status';
import { cx } from './cx';

export interface StatusSelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange' | 'aria-label'> {
  value: StatusOption;
  options: ReadonlyArray<StatusOption>;
  onChange?: (value: StatusOption) => void;
  /** What this control sets, for example "Tracker status" or "Lead approval". */
  label: string;
  /** Text for the empty (not set) option, "-" by default. Today shows "Pending". */
  emptyLabel?: string;
}

const EMPTY = '';

/**
 * Editable status (spec 2.3): native select, appearance none, colours follow
 * the current value, data-URI chevron at right 8px center. Disabled selects
 * lose the chevron and read like a chip.
 */
export function StatusSelect({ value, options, onChange, label, emptyLabel = '-', className, disabled, ...rest }: StatusSelectProps) {
  function handle(e: ChangeEvent<HTMLSelectElement>) {
    const v = e.target.value;
    onChange?.(v === EMPTY ? null : v);
  }
  return (
    <select
      aria-label={label}
      className={cx('stsel', statusClass(value), className)}
      value={value ?? EMPTY}
      onChange={handle}
      disabled={disabled}
      {...rest}
    >
      {options.map((o) => (
        <option key={o ?? EMPTY} value={o ?? EMPTY}>
          {o ?? emptyLabel}
        </option>
      ))}
    </select>
  );
}
