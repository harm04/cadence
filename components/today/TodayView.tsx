'use client';

import { useFreshOnShow } from '@/lib/hooks/useFreshOnShow';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { APPROVALS_NOTE, leadStepNote } from '@/lib/today/approvalNote';
import { Button } from '@/components/ui/Button';
import { StatusSelect } from '@/components/ui/StatusSelect';
import { useToast } from '@/components/ui/Toast';
import { approveItems } from '@/lib/actions/ops';
import { channelName, getRealtimeClient } from '@/lib/supabase/client';
import { formatDay, formatWindow } from '@/lib/domain/dates';
import type { TodayData } from '@/lib/today/schema';
import { BlockersCard, type Option } from './BlockersCard';

interface Props {
  data: TodayData;
  checks: { code: string; name: string; month: number; label: string; soon: boolean }[];
  firstName: string;
  clients: Option[];
  team: Option[];
}

function greeting(): string {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: 'numeric', hour12: false }).format(new Date()));
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export function TodayView({ data, checks, firstName, clients, team }: Props) {
  const router = useRouter();
  useFreshOnShow(() => router.refresh(), { onMount: false });
  const { toast } = useToast();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [hello, setHello] = useState('Hello');
  const approvals = data.approvals;
  const keyOf = (a: { kind: string; id: string }) => `${a.kind}:${a.id}`;
  const maxLoad = Math.max(1, ...data.workload.map((w) => w.open));

  useEffect(() => setHello(greeting()), []);
  useEffect(() => setSelected((cur) => new Set([...cur].filter((k) => approvals.some((a) => keyOf(a) === k)))), [approvals]);

  // Live: approvals, links and blockers from anyone.
  const timer = useRef<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    const soon = () => {
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => router.refresh(), 800);
    };
    void getRealtimeClient().then((sb) => {
      if (!sb || cancelled) return;
      const ch = sb
        .channel(channelName('today'))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'tracker_entries' }, soon)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'member_tasks' }, soon)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'evidence_links' }, soon)
        .subscribe();
      cleanup = () => void sb.removeChannel(ch);
    });
    return () => {
      cancelled = true;
      if (timer.current) window.clearTimeout(timer.current);
      cleanup?.();
    };
  }, [router]);

  async function approve(keys: string[], value: 'Approved' | 'Redo' = 'Approved') {
    const items = approvals.filter((a) => keys.includes(keyOf(a))).map((a) => ({ kind: a.kind, id: a.id }));
    if (!items.length || busy) return;
    setBusy(true);
    const res = await approveItems({ items, value });
    setBusy(false);
    if (!res.ok) {
      toast(res.error, { tone: 'error', duration: 6000 });
      return;
    }
    const { done, failed } = res.data;
    if (done) {
      toast(
        value === 'Approved'
          ? `${done} ${done === 1 ? 'task' : 'tasks'} approved and marked Done in the Tracker`
          : `${done} ${done === 1 ? 'task' : 'tasks'} sent back for redo`,
      );
    }
    if (failed.length) toast(failed[0]?.error ?? 'Some approvals failed.', { tone: 'error', duration: 6000 });
    setSelected(new Set());
    router.refresh();
  }

  // Keyboard: A approves the selected items (spec 1, keyboard).
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.key === 'a' || e.key === 'A') && selectedRef.current.size) {
        e.preventDefault();
        void approve([...selectedRef.current]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approvals]);

  const allKeys = useMemo(() => approvals.map(keyOf), [approvals]);
  const allOn = allKeys.length > 0 && allKeys.every((k) => selected.has(k));

  return (
    <div className="today">
      <div className="thead">
        <div>
          <h2 className="th1">
            {hello}, {firstName}
          </h2>
          <p className="th2">
            {approvals.length} waiting for your approval | {data.overdueCount} overdue {data.overdueCount === 1 ? 'task' : 'tasks'} |{' '}
            {data.blockers.length} open {data.blockers.length === 1 ? 'blocker' : 'blockers'}
          </p>
        </div>
        <span className="small muted">Keys: / search, A approve selected, ? shortcuts</span>
      </div>

      <div className="todo-grid">
        <section className="card" aria-labelledby="t-ap">
          <div className="card-head">
            <span id="t-ap">1. Waiting for your approval</span>
            <span className="cnt2">{approvals.length}</span>
            <span className="flex-1" />
            <Button
              variant="quiet"
              size="sm"
              disabled={!approvals.length}
              onClick={() => setSelected(allOn ? new Set() : new Set(allKeys))}
            >
              {allOn ? 'Clear selection' : 'Select all'}
            </Button>
            <Button variant="primary" size="sm" disabled={!selected.size || busy} onClick={() => void approve([...selected])}>
              Approve selected{selected.size ? ` (${selected.size})` : ''}
            </Button>
          </div>
          <p className="small muted tnote">{APPROVALS_NOTE}</p>
          <table className="tbl plain" id="apTbl">
            <tbody>
              {approvals.length === 0 ? (
                <tr>
                  <td className="muted">Nothing waiting</td>
                </tr>
              ) : null}
              {approvals.map((a) => {
                const k = keyOf(a);
                const late = a.due < data.today;
                return (
                  <tr key={k} className={selected.has(k) ? 'own' : undefined}>
                    <td style={{ width: 34 }}>
                      <input
                        type="checkbox"
                        aria-label={`Select ${a.clientName} ${a.title}`}
                        checked={selected.has(k)}
                        onChange={(e) =>
                          setSelected((cur) => {
                            const n = new Set(cur);
                            if (e.target.checked) n.add(k);
                            else n.delete(k);
                            return n;
                          })
                        }
                      />
                    </td>
                    <td className="b">
                      {a.clientName}
                      <div className="small muted">{a.clientCode ?? 'Own task'}</div>
                    </td>
                    <td>
                      {a.title}
                      <div className="small muted">
                        {a.owner} | {a.links} {a.links === 1 ? 'link' : 'links'}
                        {a.kind === 'own' ? ' | own task' : ''} | {leadStepNote(a)}
                      </div>
                    </td>
                    <td className="tdue">
                      {formatDay(a.due, false)}
                      {late ? <span className="late">{Math.round((Date.parse(data.today) - Date.parse(a.due)) / 864e5)}d late</span> : null}
                    </td>
                    <td style={{ width: 120 }}>
                      <StatusSelect
                        label={`Admin approval for ${a.title}, ${a.clientName}`}
                        value={null}
                        emptyLabel="Pending"
                        options={[null, 'Approved', 'Redo']}
                        disabled={busy}
                        onChange={(v) => v && void approve([k], v as 'Approved' | 'Redo')}
                      />
                    </td>
                    <td>
                      {a.kind === 'entry' && a.clientCode && a.taskCode ? (
                        <Link className="btn btn-quiet btn-sm" href={`/tracker?client=${a.clientCode}&task=${a.taskCode}`}>
                          Review
                        </Link>
                      ) : (
                        <Link className="btn btn-quiet btn-sm" href="/weekly">
                          Review
                        </Link>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>

        <section className="card" aria-labelledby="t-od">
          <div className="card-head">
            <span id="t-od">2. Overdue (more than 7 days)</span>
            <span className="cnt2">{data.overdueCount}</span>
            <span className="flex-1" />
            <Link className="btn btn-quiet btn-sm" href="/tracker?filter=overdue">
              Show in Tracker
            </Link>
          </div>
          <table className="tbl plain">
            <tbody>
              {data.overdue.length === 0 ? (
                <tr>
                  <td className="muted">Nothing overdue</td>
                </tr>
              ) : null}
              {data.overdue.slice(0, 8).map((o) => (
                <tr key={o.id}>
                  <td className="b">{o.clientName}</td>
                  <td>
                    {o.title}
                    <div className="small muted">{o.owner}</div>
                  </td>
                  <td>
                    <span className="late">{o.days}d late</span>
                  </td>
                  <td>
                    <Link className="btn btn-quiet btn-sm" href={`/tracker?client=${o.clientCode}&task=${o.taskCode}`}>
                      Open
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.overdueCount > 8 ? <p className="small muted tnote">and {data.overdueCount - 8} more in the Tracker.</p> : null}
        </section>

        <section className="card" aria-labelledby="t-wl">
          <div className="card-head">
            <span id="t-wl">3. Team workload, this week</span>
            <span className="flex-1" />
            <span className="small muted">open tasks due {formatWindow(data.weekStart, data.weekEnd)}</span>
          </div>
          <div className="card-body">
            {data.workload.map((w) => (
              <Link key={w.id} href={`/weekly/${w.name.toLowerCase()}`} className="wl-row">
                <span className="wl-n">{w.name}</span>
                <span className="wl-bar" role="img" aria-label={`${w.open} open tasks`}>
                  <i style={{ width: `${(w.open / maxLoad) * 100}%` }} />
                </span>
                <span className="wl-c">{w.open}</span>
              </Link>
            ))}
            <p className="small muted" style={{ marginTop: 8 }}>
              Click a name to open their weekly table. Move projects in Manage, Team.
            </p>
          </div>
        </section>

        <section className="card" aria-labelledby="t-bl">
          <div className="card-head">
            <span id="t-bl">4. Broken proof links</span>
            <span className="cnt2">{data.broken.length}</span>
          </div>
          <table className="tbl plain">
            <tbody>
              {data.broken.length === 0 ? (
                <tr>
                  <td className="muted">Every checked link loads</td>
                </tr>
              ) : null}
              {data.broken.slice(0, 8).map((b) => (
                <tr key={b.id}>
                  <td className="b">{b.clientName ?? 'Weekly task'}</td>
                  <td>
                    {b.title}
                    <div className="small muted">
                      <a className="lnk" href={b.url} target="_blank" rel="noopener noreferrer">
                        {b.url.replace(/^https?:\/\//, '').slice(0, 48)}
                      </a>
                    </div>
                  </td>
                  <td>
                    <span className="late">{b.code ? `HTTP ${b.code}` : 'No answer'}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <BlockersCard rows={data.blockers} clients={clients} team={team} editor title="5. Blockers and handovers" />

        <section className="card" aria-labelledby="t-mc">
          <div className="card-head">
            <span id="t-mc">6. Month checks</span>
            <span className="cnt2">{checks.length}</span>
          </div>
          <table className="tbl plain">
            <tbody>
              {checks.length === 0 ? (
                <tr>
                  <td className="muted">No 3rd, 6th, 9th or 12th month clients right now</td>
                </tr>
              ) : null}
              {checks.map((c) => (
                <tr key={c.code}>
                  <td className="b">{c.name}</td>
                  <td>
                    <span className={`mbadge ${c.soon ? 'mw' : `m${c.month}`}`}>{c.label}</span>
                    <div className="small muted">
                      {c.code} | month {c.month}
                    </div>
                  </td>
                  <td>
                    <Link className="btn btn-quiet btn-sm" href={`/clients/${c.code}`}>
                      Client 360
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}
