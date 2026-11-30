'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Tabs } from '@/components/ui/Tabs';
import { StatusChip } from '@/components/ui/StatusChip';
import { loadShareOptions, type ShareOptions } from '@/lib/actions/chat';
import type { ShareRef } from '@/lib/chat/model';

export interface PickedShare {
  ref: ShareRef;
  label: string;
}

type Tab = 'task' | 'client' | 'report';

/** Share from Cadence (spec 3.5): Tasks for one client, Clients, Reports. */
export function ShareModal({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (s: PickedShare) => void }) {
  const [tab, setTab] = useState<Tab>('task');
  const [client, setClient] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [data, setData] = useState<ShareOptions | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setLoading(true);
    void loadShareOptions({ clientCode: client }).then((res) => {
      if (!live) return;
      setLoading(false);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setError(null);
      setData(res.data);
      if (!client && res.data.clients[0]) setClient(res.data.clients[0].code);
    });
    return () => {
      live = false;
    };
  }, [open, client]);

  useEffect(() => {
    if (open) setTimeout(() => searchRef.current?.focus(), 20);
    else setQ('');
  }, [open, tab]);

  const needle = q.trim().toLowerCase();
  const rows = useMemo(() => {
    if (!data) return [];
    const match = (s: string) => !needle || s.toLowerCase().includes(needle);
    if (tab === 'client')
      return data.clients
        .filter((c) => match(`${c.name} ${c.code} ${c.type}`))
        .map((c) => ({
          key: c.code,
          title: c.name,
          sub: `${c.code} · ${c.type}`,
          status: null as string | null,
          pick: { ref: { type: 'client', clientCode: c.code }, label: c.name } satisfies PickedShare,
        }));
    if (tab === 'report')
      return data.reports
        .filter((r) => match(`${r.title} ${r.month}`))
        .map((r) => ({
          key: r.id,
          title: r.title,
          sub: r.month,
          status: r.status,
          pick: { ref: { type: 'report', reportId: r.id }, label: `Report · ${r.title}` } satisfies PickedShare,
        }));
    const code = client ?? '';
    return data.tasks
      .filter((t) => match(`${code} ${t.title} ${t.taskCode} ${t.phase} ${t.owner}`))
      .map((t) => ({
        key: t.taskCode,
        title: `${code} · ${t.title}`,
        sub: `${t.phase} · ${t.owner}`,
        status: t.status,
        pick: { ref: { type: 'task', clientCode: code, taskCode: t.taskCode }, label: `${code} · ${t.title}` } satisfies PickedShare,
      }));
  }, [data, tab, needle, client]);

  const noun = tab === 'task' ? 'tasks' : tab === 'client' ? 'clients' : 'reports';
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Share from Cadence"
      titleAside={<span className="small muted">Cards stay live in chat</span>}
      width={620}
    >
      <Tabs
        label="What to share"
        value={tab}
        onChange={setTab}
        items={[
          { value: 'task', label: 'Tasks' },
          { value: 'client', label: 'Clients' },
          { value: 'report', label: 'Reports' },
        ]}
      />
      <div className="ptools" style={{ margin: '10px 0' }}>
        {tab === 'task' && data ? (
          <label className="fsel">
            Client
            <select aria-label="Client" value={client ?? ''} onChange={(e) => setClient(e.target.value)}>
              {data.clients.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
            <ChevronDown size={11} strokeWidth={2.4} aria-hidden="true" />
          </label>
        ) : null}
        <label className="psearch">
          <Search size={13} aria-hidden="true" />
          <input
            ref={searchRef}
            type="search"
            value={q}
            placeholder={`Search ${noun}`}
            aria-label={`Search ${noun}`}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
      </div>
      <div className="share-list" role="list" aria-busy={loading}>
        {error ? (
          <div className="small muted" style={{ padding: 12 }}>
            {error}
          </div>
        ) : null}
        {rows.slice(0, 400).map((r) => (
          <button key={r.key} type="button" role="listitem" className="srow" onClick={() => onPick(r.pick)}>
            <span className="sw">
              <b>{r.title}</b>
              <em>{r.sub}</em>
            </span>
            {r.status ? <StatusChip className="st" value={r.status === '-' ? null : r.status} /> : null}
          </button>
        ))}
        {!loading && !error && rows.length === 0 ? (
          <div className="small muted" style={{ padding: 12 }}>
            Nothing found
          </div>
        ) : null}
        {loading && !data ? (
          <div className="small muted" style={{ padding: 12 }}>
            Loading
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
