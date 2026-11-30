'use client';

import { cx } from './cx';

export interface ToggleProps {
  checked: boolean;
  onChange?: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  className?: string;
}

/** 32x18 switch. On = #3C4150. Uses role="switch" so screen readers announce on/off. */
export function Toggle({ checked, onChange, label, disabled, className }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={cx('tg', className)}
      onClick={() => onChange?.(!checked)}
    >
      <i aria-hidden="true" />
    </button>
  );
}
