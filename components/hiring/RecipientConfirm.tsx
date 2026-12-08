'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';
import type { Prepared } from '@/lib/actions/hiring/emailCore';

/** The confirm step: who gets what, who is left out and why, from which address. Nothing is sent before the button. */
export function RecipientConfirm({ prepared, busy, confirmLabel, onConfirm, onBack }: { prepared: Prepared; busy: boolean; confirmLabel: string; onConfirm: () => void; onBack: () => void }) {
  const [pick, setPick] = useState(0);
  const p = prepared.previews[pick];
  return (
    <div className="grid gap-3" data-testid="recipient-confirm">
      <dl className="hb-kv m-0">
        <dt>From</dt>
        <dd className="m-0">{prepared.from}</dd>
        <dt>Reply-to</dt>
        <dd className="m-0">{prepared.replyTo ?? 'Same as From'}</dd>
        <dt>Recipients</dt>
        <dd className="m-0">
          <strong data-testid="recipient-count">{prepared.recipients.length}</strong>
          {prepared.sendAfterHours > 0 ? `, sent after ${prepared.sendAfterHours} hours. You can undo until then.` : ', sent right away.'}
        </dd>
      </dl>
      {prepared.excluded.length ? (
        <div>
          <strong className="small">Not included ({prepared.excluded.length})</strong>
          <ul className="m-0 pl-4 small" data-testid="excluded-list">
            {prepared.excluded.map((e) => (
              <li key={e.applicationId}>
                {e.name}: {e.reason}
                {e.detail ? ` (${e.detail})` : ''}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {prepared.recipients.length ? (
        <div className="hb-grid2">
          <ul className="m-0 grid gap-1 p-0" style={{ listStyle: 'none', maxHeight: 220, overflow: 'auto' }}>
            {prepared.recipients.map((r, i) => (
              <li key={r.applicationId}>
                <button type="button" className="btn btn-sm" aria-pressed={pick === i} onClick={() => setPick(i)}>
                  {r.name} ({r.to})
                </button>
              </li>
            ))}
          </ul>
          {p ? (
            <div>
              <div className="small muted">Preview for {p.name}</div>
              <div className="hb-pre">
                <strong>{p.subject}</strong>
                {'\n\n'}
                {p.body}
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="muted m-0">No one can receive this email.</p>
      )}
      <div className="flex gap-2">
        <Button onClick={onBack} disabled={busy}>
          Back
        </Button>
        <Button variant="primary" disabled={busy || !prepared.recipients.length} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </div>
  );
}
