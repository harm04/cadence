'use client';

import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { ChevronDown } from 'lucide-react';
import { statusClass, type StatusOption } from '@/lib/status';
import { StatusSelect } from './StatusSelect';
import { cx } from './cx';

interface BaseProps {
  value: StatusOption;
  className?: string;
}

interface ReadOnlyChip extends BaseProps {
  editable?: false;
  /** Renders the chip as a button with a chevron that opens a menu (Tracker cell, drawer status). */
  onOpen?: ButtonHTMLAttributes<HTMLButtonElement>['onClick'];
  label?: string;
}

interface EditableChip extends BaseProps {
  editable: true;
  options: ReadonlyArray<StatusOption>;
  onChange: (value: StatusOption) => void;
  label: string;
  disabled?: boolean;
}

export type StatusChipProps = ReadOnlyChip | EditableChip;

function Chevron() {
  return <ChevronDown className="cv" size={9} strokeWidth={3} aria-hidden="true" />;
}

/**
 * The one status component (spec 2.3).
 *  - read-only: bordered rectangle, no chevron
 *  - with onOpen: same chip as a button with a chevron (opens a status menu)
 *  - editable: native select styled per value, with chevron
 * Empty (not marked) shows "-" with a dashed border.
 */
export const StatusChip = forwardRef<HTMLButtonElement, StatusChipProps>(function StatusChip(props, ref) {
  if (props.editable) {
    return (
      <StatusSelect
        value={props.value}
        options={props.options}
        onChange={props.onChange}
        label={props.label}
        disabled={props.disabled}
        className={props.className}
      />
    );
  }
  const text = props.value ?? '-';
  if (props.onOpen) {
    return (
      <button
        ref={ref}
        type="button"
        className={cx('st', statusClass(props.value), props.className)}
        onClick={props.onOpen}
        aria-label={props.label ? `${props.label}: ${text}` : undefined}
        aria-haspopup="menu"
      >
        {text}
        <Chevron />
      </button>
    );
  }
  return <span className={cx('st', statusClass(props.value), props.className)}>{text}</span>;
});
