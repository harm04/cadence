'use client';

import { Modal } from '@/components/ui/Modal';

const KEYS: ReadonlyArray<[string, string, boolean]> = [
  ['/ or ⌘K', 'Search clients and tasks', false],
  ['?', 'Show this list', false],
  ['T', 'Today', true],
  ['G', 'Tracker', false],
  ['W', 'Weekly tables', false],
  ['A', 'Approve the selected Today item', true],
  ['Esc', 'Close drawer, dialog or Pilot', false],
];

export function ShortcutsDialog({ open, onClose, isAdmin }: { open: boolean; onClose: () => void; isAdmin: boolean }) {
  return (
    <Modal open={open} onClose={onClose} title="Keyboard shortcuts" width={420}>
      <dl className="m-0 grid grid-cols-[110px_1fr] gap-y-2 text-[12.5px]">
        {KEYS.filter(([, , adminOnly]) => isAdmin || !adminOnly).map(([k, what]) => (
          <div key={k} className="contents">
            <dt>
              <kbd className="kb">{k}</kbd>
            </dt>
            <dd className="m-0 text-ink-2">{what}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}
