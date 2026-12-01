'use client';

import { useId, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useDialogFocus, useEscape } from './useEscape';
import { usePresence, useIsClient } from './usePresence';
import { cx } from './cx';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** Extra content on the right of the title, for example "15 of 29 clients". */
  titleAside?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  className?: string;
}

/** Centered dialog: 8px radius, soft neutral shadow, Esc and scrim click close it, focus is trapped, rendered in <body>. */
export function Modal({ open, onClose, title, titleAside, children, footer, width = 520, className }: ModalProps) {
  const titleId = useId();
  const ref = useDialogFocus(open, true);
  useEscape(open, onClose);
  const presence = usePresence(open, 180);
  const client = useIsClient();
  if (!presence.mounted || !client) return null;
  // Portaled to <body> so no card, transform or overflow on an ancestor can clip it or
  // shrink the overlay: the scrim always covers the whole window.
  return createPortal(
    <div className="scrim" data-state={presence.state} onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        // Keep the browser from moving focus to <body> after we hand it back to the trigger.
        e.preventDefault();
        onClose();
      }}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        inert={presence.state === 'closed' ? true : undefined}
        data-state={presence.state}
        className={cx('modal', className)}
        style={{ width }}
      >
        <div className="modal-h">
          <span id={titleId} className="modal-t">{title}</span>
          {titleAside ? <span className="text-[12px] font-medium text-muted font-body">{titleAside}</span> : null}
          <button type="button" className="xbtn" aria-label="Close" onClick={onClose}>
            <X size={14} strokeWidth={2.4} aria-hidden="true" />
          </button>
        </div>
        <div className="modal-b">{children}</div>
        {footer ? <div className="modal-f">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
