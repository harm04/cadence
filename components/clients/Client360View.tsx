'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { StatusChip } from '@/components/ui/StatusChip';
import { ViewOnlyBadge } from '@/components/ui/ViewOnlyBadge';
import { useToast } from '@/components/ui/Toast';
import { setAssignment } from '@/lib/actions/weekly';
import { formatDay } from '@/lib/domain/dates';
import { weekRangeLabel } from '@/lib/domain/weeklyMessage';
import { rememberClient } from '@/lib/lastClient';
import type { Client360 } from '@/lib/reports/schema';
import { channelName, getRealtimeClient } from '@/lib/supabase/client';

interface Props {
  data: Client360;
  editor: boolean;
  clients: Array<{ code: string; name: string }>;
  members: Array<{ id: string; short: string }>;
}

/** Client 360 (spec 3.6). No weekly message card here: only the link to Weekly Messages in Client reports. */
export function Client360View({ data, editor, clients, members }: Props) {
  const router = useRouter();
  const { toast } = useToast();
  const c = data.client;
  const [team, setTeam] = useState(data.team);
  useEffect(() => setTeam(data.team), [data.team]);
  useEffect(() => rememberClient(c.code), [c.code]);

  const timer = useRef<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    const soon = () => {
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => router.refresh(), 900);
    };
    void getRealtimeClient().then((sb) => {
      if (!sb || cancelled) return;
      const ch = sb
        .channel(channelName('c360'))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'tracker_entries', filter: `client_id=eq.${c.id}` }, soon)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'client_reports', filter: `client_id=eq.${c.id}` }, soon)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'client_assignments', filter: `client_id=eq.${c.id}` }, soon)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'evidence_links' }, soon)
        .subscribe();
      cleanup = () => void sb.removeChannel(ch);
    });
    return () => {
      cancelled = true;
      if (timer.current) window.clearTimeout(timer.current);
      cleanup?.();
    };
  }, [c.id, router]);

  async function assign(userId: string, on: boolean) {
    const short = members.find((m) => m.id === userId)?.short ?? '';
    setTeam((t) => (on ? [...t, { id: userId, short, isAdmin: false }] : t.filter((m) => m.id !== userId)));
    const res = await setAssignment({ userId, clientId: c.id, assigned: on });
    if (!res.ok) {
      toast(res.error, { tone: 'error' });
      router.refresh();
    } else toast(on ? `${c.name} assigned to ${short} · added to their weekly table` : `${c.name} removed from ${short}`);
  }

  const weekEnd = new Date(Date.parse(`${data.weekStart}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
  const shownTeam = team.filter((m) => !m.isAdmin);
  const kpis = [
    { n: data.done, l: 'Tasks done', h: 'Marked Done in the Tracker' },
    { n: data.due, l: 'Tasks due', h: 'Open, not yet approved' },
    { n: data.overdue.length, l: 'Overdue', h: 'Due for more than 7 days' },
    { n: data.links, l: 'Proof links', h: `${data.badLinks} not loading (404)` },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h2 className="page-title">
            {c.name} {editor ? null : <ViewOnlyBadge />}
          </h2>
          <p className="page-sub">
            {c.type} | {data.done} done | {data.due} due | portal {c.portalEmail || 'not set'}
          </p>
        </div>
        <div className="flex-1" />
        <label className="fsel">
          Client
          <select value={c.code} aria-label="Client" onChange={(e) => router.push(`/clients/${e.target.value}`)}>
            {clients.map((x) => (
              <option key={x.code} value={x.code}>
                {x.name} ({x.code})
              </option>
            ))}
          </select>
          <ChevronDown size={11} strokeWidth={2.4} aria-hidden="true" />
        </label>
      </div>

      <div className="kpis mb-[14px]">
        {kpis.map((k) => (
          <div key={k.l} className="kpi">
            <div className="kpi-num">{k.n}</div>
            <div className="kpi-label">{k.l}</div>
            <div className="kpi-hint">{k.h}</div>
          </div>
        ))}
      </div>

      <div className="c360">
        <div className="grid gap-3">
          <section className="card">
            <div className="card-head">
              Progress by phase
              <span className="flex-1" />
              <span className="cnote">started tasks only</span>
            </div>
            <div className="card-body">
              {data.phases.length === 0 ? <p className="jt2">No tasks have started yet.</p> : null}
              {data.phases.map((p) => (
                <div key={p.seq} className="barrow">
                  <span className="bn">{p.label}</span>
                  <span className="bar" role="img" aria-label={`${p.done} of ${p.total} done`}>
                    <i style={{ width: `${p.total ? (p.done / p.total) * 100 : 0}%` }} />
                  </span>
                  <span className="bc">
                    {p.done} / {p.total}
                  </span>
                </div>
              ))}
            </div>
          </section>
          <section className="card">
            <div className="card-head">
              Overdue tasks <span className="cnt2">{data.overdue.length}</span>
            </div>
            <div className="card-body">
              {data.overdue.slice(0, 8).map((o) => (
                <div key={o.taskId} className="jrow">
                  <span className="dotx w" aria-hidden="true" />
                  <div className="flex-1">
                    <div className="jt1">{o.title}</div>
                    <div className="jt2">
                      {o.owner} | {o.late} days late
                    </div>
                  </div>
                  <Link className="btn btn-quiet btn-sm" href={`/tracker?client=${c.code}&task=${o.taskCode}`}>
                    Open
                  </Link>
                </div>
              ))}
              {data.overdue.length === 0 ? <p className="jt2">Nothing overdue</p> : null}
              {data.overdue.length > 8 ? <p className="jt2">and {data.overdue.length - 8} more in the Tracker</p> : null}
            </div>
          </section>
          <section className="card">
            <div className="card-head">
              Done this week <span className="cnt2">{data.doneThisWeek.length}</span>
              <span className="flex-1" />
              <span className="cnote">{weekRangeLabel(data.weekStart, weekEnd)}</span>
            </div>
            <div className="card-body">
              {data.doneThisWeek.map((t) => (
                <div key={t.taskId} className="jrow">
                  <span className="dotx" aria-hidden="true" />
                  <div className="flex-1">
                    <div className="jt1">{t.title}</div>
                    <div className="jt2">
                      {t.owner} | {t.links} proof link{t.links === 1 ? '' : 's'}
                    </div>
                  </div>
                  <StatusChip value="Done" />
                </div>
              ))}
              {data.doneThisWeek.length === 0 ? <p className="jt2">No tasks finished this week yet</p> : null}
            </div>
          </section>
        </div>

        <div className="grid content-start gap-3">
          <section className="card">
            <div className="card-head">Assigned team</div>
            <div className="card-body">
              <div className="achips">
                {shownTeam.map((m) => (
                  <span key={m.id} className="achip">
                    {m.short}
                    {editor ? (
                      <button
                        type="button"
                        aria-label={`Remove ${m.short} from ${c.name}`}
                        title="Remove"
                        onClick={() => void assign(m.id, false)}
                      >
                        <X size={11} aria-hidden="true" />
                      </button>
                    ) : null}
                  </span>
                ))}
                {shownTeam.length === 0 ? <span className="jt2">Only Admins</span> : null}
                {editor && members.some((m) => !team.some((t) => t.id === m.id)) ? (
                  <select
                    className="asel"
                    value=""
                    aria-label={`Assign a member to ${c.name}`}
                    onChange={(e) => e.target.value && void assign(e.target.value, true)}
                  >
                    <option value="">+ Assign member</option>
                    {members
                      .filter((m) => !team.some((t) => t.id === m.id))
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.short}
                        </option>
                      ))}
                  </select>
                ) : null}
              </div>
            </div>
          </section>
          <section className="card">
            <div className="card-head">Details and links</div>
            <div className="card-body">
              <div className="kv2">
                <div className="k">Client ID</div>
                <div>{c.code}</div>
                <div className="k">Client type</div>
                <div>{c.type}</div>
                <div className="k">New / Old</div>
                <div>{c.newOld}</div>
                <div className="k">Onboarded</div>
                <div>{formatDay(c.onboarding)}</div>
                <div className="k">Portal email</div>
                <div>{c.portalEmail || 'Not set'}</div>
                <div className="k">Data sheet</div>
                <div>{linkOrText(c.sheetUrl, editor)}</div>
                <div className="k">Drive folder</div>
                <div>{linkOrText(c.driveUrl, editor)}</div>
              </div>
            </div>
          </section>
          <section className="card">
            <div className="card-head">
              Reports <span className="cnt2">{data.reports.length}</span>
              <span className="flex-1" />
              <Link className="lnk text-[12px] font-medium" href={`/reports?tab=weekly&client=${c.code}`}>
                Open Weekly Messages in Client reports
              </Link>
            </div>
            <div className="card-body">
              {data.reports.slice(0, 5).map((r) => (
                <div key={r.id} className="jrow">
                  <span className="dotx" aria-hidden="true" />
                  <div className="flex-1">
                    <div className="jt1">
                      {r.type} | {r.month}
                    </div>
                    <div className="jt2">
                      {r.fileName ?? (r.url ? 'Google Drive link' : 'Not uploaded')}
                      {r.hidden ? ' | hidden from client' : ''}
                    </div>
                  </div>
                  <StatusChip value={r.status} />
                </div>
              ))}
              {data.reports.length === 0 ? <p className="jt2">No reports uploaded yet</p> : null}
              {editor ? (
                <Button size="sm" className="mt-2" onClick={() => router.push(`/reports?upload=${c.code}`)}>
                  Upload report
                </Button>
              ) : null}
            </div>
          </section>
        </div>
      </div>
    </>
  );
}

function linkOrText(url: string | null, editor: boolean) {
  if (!url) return 'Not set';
  if (!editor) return <span className="text-muted">{url}</span>;
  return (
    <a className="lnk" href={url} target="_blank" rel="noopener noreferrer">
      {url.replace(/^https?:\/\//, '').slice(0, 48)}
    </a>
  );
}
