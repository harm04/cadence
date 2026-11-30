'use client';

import { useId, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useDialogFocus, useEscape } from './useEscape';
import { usePresence, useIsClient } from './usePresence';
import { cx } from './cx';

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** Small line above the title, for example the breadcrumb "PXL-024 / TASK-046 · P2". */
  eyebrow?: ReactNode;
  /** Content left of the title (Pilot's icon). */
  leading?: ReactNode;
  /** Small line under the title, for example "Signed in as Admin User · Admin, can change anything". */
  subtitle?: ReactNode;
  /** Replaces the default footer bar style (Pilot uses its own white footer). */
  footerClassName?: string;
  children: ReactNode;
  footer?: ReactNode;
  /** task = 452px task drawer, pilot = 420px Pilot drawer. */
  variant?: 'task' | 'pilot';
  /** Pilot only: a task drawer is open, so sit directly to its left. */
  besideTaskDrawer?: boolean;
  className?: string;
  bodyClassName?: string;
}

/**
 * Right-side panel (spec 2.6 and 7). Non-modal: the scrim is visual only
 * (pointer-events none) so the page stays usable. Esc closes it.
 * Spring slide in, ease-out slide away, with a short backdrop fade.
 */
export function Drawer({
  open,
  onClose,
  title,
  eyebrow,
  leading,
  subtitle,
  footerClassName,
  children,
  footer,
  variant = 'task',
  besideTaskDrawer,
  className,
  bodyClassName,
}: DrawerProps) {
  const titleId = useId();
  const ref = useDialogFocus(open, false);
  useEscape(open, onClose);
  const presence = usePresence(open, 220);
  const client = useIsClient();
  if (!presence.mounted || !client) return null;
  const showScrim = variant === 'task' || !besideTaskDrawer;
  return createPortal(
    <>
      {showScrim ? <div className="drawer-scrim" data-state={presence.state} aria-hidden="true" /> : null}
      <aside
        ref={ref}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        tabIndex={-1}
        inert={presence.state === 'closed' ? true : undefined}
        data-state={presence.state}
        className={cx('drawer', variant === 'pilot' && 'pilot', besideTaskDrawer && 'task-open', className)}
      >
        <div className="dr-h">
          {leading}
          <div className="min-w-0 flex-1">
            {eyebrow ? <div className="text-[11.5px] font-semibold text-muted">{eyebrow}</div> : null}
            <h2 id={titleId} className="dr-title">
              {title}
            </h2>
            {subtitle ? <div className="text-[11.5px] text-muted">{subtitle}</div> : null}
          </div>
          <button type="button" className="xbtn" aria-label="Close" onClick={onClose}>
            <X size={14} strokeWidth={2.4} aria-hidden="true" />
          </button>
        </div>
        <div className={cx('dr-b', bodyClassName)}>{children}</div>
        {footer ? <div className={footerClassName ?? 'dr-f'}>{footer}</div> : null}
      </aside>
    </>,
    document.body,
  );
}
