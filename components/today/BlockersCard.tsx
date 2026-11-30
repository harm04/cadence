'use client';

import { ChevronDown } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { addBlocker, updateBlocker } from '@/lib/actions/ops';
import type { TodayData } from '@/lib/today/schema';

export interface Option {
  id: string;
  name: string;
}

export const BLOCKER_STATUSES = ['Blocked', 'Waiting on client', 'Waiting on team', 'Handover'] as const;
type BlockerStatus = (typeof BLOCKER_STATUSES)[number];

interface Props {
  rows: TodayData['blockers'];
  clients: Option[];
  team: Option[];
  /** Admin: can change status and owner, and resolve. Anyone on staff can add. */
  editor: boolean;
  title: string;
}

/** Blockers and handovers (spec 3.8): client, blocked by, days, owner, status. */
export function BlockersCard({ rows, clients, team, editor, title }: Props) {
  const router = useRouter();
  const { toast } = useToast();
  const [adding, setAdding] = useState(false);
  const [clientId, setClientId] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [blockedBy, setBlockedBy] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy('add');
    const res = await addBlocker({ clientId: clientId || null, ownerId: ownerId || null, blockedBy });
    setBusy(null);
    if (!res.ok) {
      setError(Object.values(res.fieldErrors ?? {})[0] ?? res.error);
      return;
    }
    setError(null);
    setBlockedBy('');
    setClientId('');
    setOwnerId('');
    setAdding(false);
    toast('Blocker added');
    router.refresh();
  }

  async function edit(input: Parameters<typeof updateBlocker>[0], done: string) {
    setBusy(input.id);
    const res = await updateBlocker(input);
    setBusy(null);
    if (!res.ok) {
      toast(res.error, { tone: 'error', duration: 6000 });
      return;
    }
    toast(done);
    router.refresh();
  }

  return (
    <section className="card" aria-labelledby="t-blk">
      <div className="card-head">
        <span id="t-blk">{title}</span>
        <span className="cnt2">{rows.length}</span>
        <span className="flex-1" />
        <Button variant="quiet" size="sm" onClick={() => {
            setAdding((v) => !v);
            setError(null);
          }}
          aria-expanded={adding}
        >
          {adding ? 'Cancel' : 'Add blocker'}
        </Button>
      </div>
      {adding ? (
        <form className="blk-form" onSubmit={(e) => void add(e)}>
          <label className="fl" htmlFor="blkBy">
            Blocked by
          </label>
          <input
            id="blkBy"
            className="inp"
            value={blockedBy}
            maxLength={300}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'blkErr' : undefined}
            onChange={(e) => {
              setBlockedBy(e.target.value);
              setError(null);
            }}
            placeholder="Waiting for menu photos from the client"
          />
          <div className="blk-row">
            <span className="fsel">
              Client
              <select aria-label="Client" value={clientId} onChange={(e) => setClientId(e.target.value)}>
                <option value="">No client</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <ChevronDown size={13} aria-hidden />
            </span>
            <span className="fsel">
              Owner
              <select aria-label="Owner" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
                <option value="">Me</option>
                {team.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <ChevronDown size={13} aria-hidden />
            </span>
            <span className="flex-1" />
            <Button type="submit" variant="primary" size="sm" disabled={busy === 'add'}>
              {busy === 'add' ? 'Adding' : 'Add'}
            </Button>
          </div>
          {error ? (
            <p className="err" role="alert" id="blkErr">
              {error}
            </p>
          ) : null}
        </form>
      ) : null}
      <table className="tbl plain" id="blkTbl">
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td className="muted">No open blockers</td>
            </tr>
          ) : null}
          {rows.map((b) => (
            <tr key={b.id}>
              <td className="b">{b.clientName ?? 'Team'}</td>
              <td>
                {b.blockedBy}
                <div className="small muted">
                  {b.owner ?? 'No owner'} | {b.days === 0 ? 'today' : `${b.days} ${b.days === 1 ? 'day' : 'days'}`}
                </div>
              </td>
              <td style={{ width: 170 }}>
                {editor ? (
                  <span className="fsel">
                    <select
                      aria-label={`Status of ${b.blockedBy}`}
                      value={b.status}
                      disabled={busy === b.id}
                      onChange={(e) => void edit({ id: b.id, field: 'status', value: e.target.value as BlockerStatus }, 'Status saved')}
                    >
                      {BLOCKER_STATUSES.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                    <ChevronDown size={13} aria-hidden />
                  </span>
                ) : (
                  <span className="small">{b.status}</span>
                )}
              </td>
              {editor ? (
                <>
                  <td style={{ width: 130 }}>
                    <span className="fsel">
                      <select
                        aria-label={`Owner of ${b.blockedBy}`}
                        value={b.ownerId ?? ''}
                        disabled={busy === b.id}
                        onChange={(e) => void edit({ id: b.id, field: 'owner_id', value: e.target.value || null }, 'Owner saved')}
                      >
                        <option value="">No owner</option>
                        {team.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <ChevronDown size={13} aria-hidden />
                    </span>
                  </td>
                  <td style={{ width: 90 }}>
                    <Button
                      variant="quiet"
                      size="sm"
                      disabled={busy === b.id}
                      onClick={() => void edit({ id: b.id, field: 'resolve', value: true }, 'Blocker resolved')}
                    >
                      Resolve
                    </Button>
                  </td>
                </>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
