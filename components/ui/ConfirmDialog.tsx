'use client';

import { useState, type ReactNode } from 'react';
import { Button } from './Button';
import { Modal } from './Modal';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  /** Label while the action runs, for example "Archiving". */
  busyLabel?: string;
  danger?: boolean;
  onConfirm: () => Promise<boolean | void> | boolean | void;
  onClose: () => void;
}

/**
 * Confirm a destructive or hard-to-undo step. Focus starts on Cancel, the
 * confirm button is disabled while the action runs, and the dialog closes
 * only when the action reports success (return false to keep it open).
 */
export function ConfirmDialog({ open, title, children, confirmLabel, busyLabel, danger, onConfirm, onClose }: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  async function confirm() {
    setBusy(true);
    try {
      const keepOpen = (await onConfirm()) === false;
      if (!keepOpen) onClose();
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title={title}
      width={440}
      className="confirm"
      footer={
        <>
          <Button variant="quiet" data-autofocus onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={() => void confirm()} disabled={busy} aria-busy={busy || undefined}>
            {busy ? (busyLabel ?? 'Working') : confirmLabel}
          </Button>
        </>
      }
    >
      <div className="text-[12.5px] leading-relaxed text-ink-2">{children}</div>
    </Modal>
  );
}
