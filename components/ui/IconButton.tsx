import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cx } from './cx';

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'children'> {
  /** Required: read by screen readers and shown as the tooltip. */
  label: string;
  icon: ReactNode;
  /** Success state, for example after "Copied". */
  success?: boolean;
  /** Keep the tooltip visible (for example to show "Copied"). */
  tooltipOpen?: boolean;
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
}

/** Spec 2.2: 26x26, 1px #E2E5EC border, 5px radius, 14px icon, dark tooltip on hover and focus. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, success, tooltipOpen, tooltipSide = 'top', className, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      data-tip={label}
      data-tip-side={tooltipSide === 'top' ? undefined : tooltipSide}
      className={cx('ib', success && 'ok', tooltipOpen && 'tipon', className)}
      {...rest}
    >
      {icon}
    </button>
  );
});
