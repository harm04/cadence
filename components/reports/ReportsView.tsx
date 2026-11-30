'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, FileText, RefreshCw, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { IconButton } from '@/components/ui/IconButton';
import { StatusChip } from '@/components/ui/StatusChip';
import { StatusSelect } from '@/components/ui/StatusSelect';
import { Toggle } from '@/components/ui/Toggle';
import { ViewOnlyBadge } from '@/components/ui/ViewOnlyBadge';
import { useToast } from '@/components/ui/Toast';
import { cx } from '@/components/ui/cx';
import {
  deleteReport,
  generateWeeklyMessage,
  getWeeklyMessage,
  loadMessagesOverview,
  reportLink,
  saveWeeklyMessage,
  sendWeeklyMessage,
  setReportHidden,
  setReportStatus,
  type WeeklyMessageView,
} from '@/lib/actions/reports';
import { formatDay } from '@/lib/domain/dates';
import { weekRangeLabel } from '@/lib/domain/weeklyMessage';
import { STATUS_OPTIONS } from '@/lib/status';
import type { MessagesOverview } from '@/lib/reports/schema';
import { rememberClient } from '@/lib/lastClient';
import { channelName, getRealtimeClient } from '@/lib/supabase/client';
import { UploadModal } from './UploadModal';

export interface ReportRow {
  id: string;
  clientId: string;
  clientName: string;
  clientCode: string;
  month: string;
  monthKey: string;
  type: string;
  uploaded: string;
  status: string;
  fileName: string | null;
  driveUrl: string | null;
  hasFile: boolean;
  hidden: boolean;
}

interface Props {
  initialTab: 'monthly' | 'weekly';
  initialClient: string | null;
  uploadFor: string | null;
  /** Report to highlight and scroll to (shared report cards in Team chat). */
  highlightId?: string | null;
  editor: boolean;
  /** Admin or Lead (QA item 33). */
  canDelete: boolean;
  reports: ReportRow[];
  clients: Array<{ id: string; code: string; name: string }>;
  overview: MessagesOverview;
  weekStart: string;
  today: string;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function lastMonths(today: string, n: number): Array<{ key: string; label: string }> {
  const [y = 2026, m = 1] = today.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => {
    const idx = y * 12 + (m - 1) - i;
    const yy = Math.floor(idx / 12);
    const mm = (idx % 12) + 1;
    return { key: `${yy}-${String(mm).padStart(2, '0')}`, label: `${MONTHS[mm - 1]} ${yy}` };
  });
}

/** Client reports (spec 3.7): Monthly Reports and Weekly Messages (the only place weekly messages live). */
export function ReportsView(props: Props) {
  const router = useRouter();
  const { toast } = useToast();
  const { editor, canDelete } = props;
  const [toDelete, setToDelete] = useState<ReportRow | null>(null);
  const [tab, setTab] = useState(props.initialTab);
  const [reports, setReports] = useState(props.reports);
  const [overview, setOverview] = useState(props.overview);
  const [monthFilter, setMonthFilter] = useState('all');
  const [uploadOpen, setUploadOpen] = useState(props.uploadFor !== null && editor);
  const [uploadClient, setUploadClient] = useState<string | null>(props.uploadFor);
  const [highlight, setHighlight] = useState<string | null>(props.highlightId ?? null);
  useEffect(() => {
    if (!props.highlightId) return;
    setHighlight(props.highlightId);
    requestAnimationFrame(() => document.querySelector(`[data-rep="${props.highlightId}"]`)?.scrollIntoView({ block: 'center' }));
  }, [props.highlightId]);
  const [clientId, setClientId] = useState(props.initialClient);
  useEffect(() => setReports(props.reports), [props.reports]);
  useEffect(() => setOverview(props.overview), [props.overview]);

  const months = useMemo(() => lastMonths(props.today, 6), [props.today]);
  const filters = months.slice(0, 3);

  // Live: uploads, status changes and messages from anyone.
  const timer = useRef<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    const soon = () => {
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => router.refresh(), 700);
    };
    void getRealtimeClient().then((sb) => {
      if (!sb || cancelled) return;
      const ch = sb
        .channel(channelName('reports'))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'client_reports' }, soon)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'weekly_messages' }, soon)
        .subscribe();
      cleanup = () => void sb.removeChannel(ch);
    });
    return () => {
      cancelled = true;
      if (timer.current) window.clearTimeout(timer.current);
      cleanup?.();
    };
  }, [router]);

  const shown = reports.filter((r) => monthFilter === 'all' || r.monthKey === monthFilter);

  async function open(r: ReportRow) {
    // Open the tab during the click (popup blockers), then point it at the signed link.
    const win = window.open('', '_blank');
    if (win) win.opener = null;
    const res = await reportLink({ id: r.id });
    if (!res.ok) {
      win?.close();
      return toast(res.error, { tone: 'error' });
    }
    if (win) win.location.href = res.data.url;
    else window.location.href = res.data.url;
  }

  async function status(r: ReportRow, v: string) {
    setReports((rs) => rs.map((x) => (x.id === r.id ? { ...x, status: v } : x)));
    const res = await setReportStatus({ id: r.id, status: v as 'Preparing' | 'Ready' | 'Sent' });
    if (!res.ok) {
      toast(res.error, { tone: 'error' });
      router.refresh();
    } else toast(`${r.clientName} report marked ${v}`);
  }

  async function hide(r: ReportRow, v: boolean) {
    setReports((rs) => rs.map((x) => (x.id === r.id ? { ...x, hidden: v } : x)));
    const res = await setReportHidden({ id: r.id, hidden: v });
    if (!res.ok) {
      toast(res.error, { tone: 'error' });
      router.refresh();
    } else toast(v ? `Hidden from ${r.clientName}'s portal` : `Visible in ${r.clientName}'s portal`);
  }

  async function remove(r: ReportRow): Promise<boolean> {
    const res = await deleteReport({ id: r.id });
    if (!res.ok) {
      toast(res.error, { tone: 'error' });
      return false;
    }
    setReports((rs) => rs.filter((x) => x.id !== r.id));
    toast(
      res.data.fileRemoved
        ? `${r.clientName} ${r.month} report deleted`
        : `${r.clientName} ${r.month} report deleted. The stored PDF could not be removed; it is no longer listed anywhere.`,
      res.data.fileRemoved ? undefined : { tone: 'error' },
    );
    return true;
  }

  const cols = canDelete ? 8 : 7;

  return (
    <>
      <div className="page-head">
        <div>
          <h2 className="page-title">Client reports {editor ? null : <ViewOnlyBadge />}</h2>
          <p className="page-sub">
            {tab === 'monthly'
              ? 'Upload one PDF or Drive link per client per month. It appears on the client portal unless hidden.'
              : 'Weekly messages live only here. Pilot checks the work first, you review, then send.'}
          </p>
        </div>
        <div className="flex-1" />
        <Button
          icon={<Upload size={14} aria-hidden="true" />}
          disabled={!editor}
          onClick={() => {
            setUploadClient(clientId);
            setUploadOpen(true);
          }}
        >
          Upload report
        </Button>
      </div>
      <div className="mtabs" role="tablist" aria-label="Client reports">
        {(['monthly', 'weekly'] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            className="mtab"
            aria-selected={tab === k}
            onClick={() => {
              setTab(k);
              window.history.replaceState(null, '', `/reports?tab=${k}`);
            }}
          >
            {k === 'monthly' ? 'Monthly Reports' : 'Weekly Messages'}{' '}
            <span className="c">{k === 'monthly' ? reports.length : overview.length}</span>
          </button>
        ))}
      </div>

      {tab === 'monthly' ? (
        <>
          <div className="toolbar">
            <div className="fseg" role="group" aria-label="Month">
              {[{ key: 'all', label: 'All months' }, ...filters].map((m) => (
                <button key={m.key} type="button" aria-pressed={monthFilter === m.key} onClick={() => setMonthFilter(m.key)}>
                  {m.label}
                </button>
              ))}
            </div>
            <div className="flex-1" />
            <span className="text-[11.5px] text-muted">Visible reports show in that client&apos;s portal under Reports</span>
          </div>
          <div className="tbl-wrap">
            <table className="tbl" id="repTbl">
              <thead>
                <tr>
                  <th>Client</th>
                  <th style={{ width: 140 }}>Month</th>
                  <th style={{ width: 170 }}>Report type</th>
                  <th style={{ width: 110 }}>Uploaded</th>
                  <th style={{ width: 120 }}>Status</th>
                  <th style={{ width: 280 }}>PDF / Drive link</th>
                  <th style={{ width: 140 }}>Hide from client</th>
                  {canDelete ? (
                    <th style={{ width: 56 }}>
                      <span className="sr-only">Delete</span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} data-rep={r.id} className={cx(highlight === r.id && 'own')}>
                    <td className="font-semibold">
                      {r.clientName}
                      <div className="text-[11px] font-normal text-muted">{r.clientCode}</div>
                    </td>
                    <td>{r.month}</td>
                    <td>{r.type}</td>
                    <td>{formatDay(r.uploaded)}</td>
                    <td>
                      {editor ? (
                        <StatusSelect
                          label={`Status of ${r.clientName} ${r.month} report`}
                          value={r.status}
                          options={STATUS_OPTIONS.report}
                          onChange={(v) => void status(r, String(v))}
                        />
                      ) : (
                        <StatusChip value={r.status} />
                      )}
                    </td>
                    <td>
                      {r.hasFile ? (
                        <button type="button" className="fchip" onClick={() => void open(r)}>
                          <FileText size={13} aria-hidden="true" />
                          {r.fileName ?? 'report.pdf'}
                        </button>
                      ) : r.driveUrl ? (
                        <a className="lnk" href={r.driveUrl} target="_blank" rel="noopener noreferrer" title="Google Drive PDF">
                          {r.driveUrl.replace(/^https?:\/\//, '').slice(0, 44)}
                        </a>
                      ) : (
                        <span className="text-muted">Not uploaded</span>
                      )}
                    </td>
                    <td>
                      <div className="flex items-center gap-2">
                        <Toggle
                          checked={r.hidden}
                          disabled={!editor}
                          label={`Hide ${r.clientName} ${r.month} report from the client`}
                          onChange={(v) => void hide(r, v)}
                        />
                        <span className="text-[11.5px] text-muted">{r.hidden ? 'Hidden' : 'Visible'}</span>
                      </div>
                    </td>
                    {canDelete ? (
                      <td>
                        <IconButton
                          label={`Delete ${r.clientName} ${r.month} report`}
                          icon={<Trash2 size={14} aria-hidden="true" />}
                          onClick={() => setToDelete(r)}
                        />
                      </td>
                    ) : null}
                  </tr>
                ))}
                {shown.length === 0 ? (
                  <tr>
                    <td colSpan={cols} className="text-muted">
                      No reports {monthFilter === 'all' ? 'uploaded yet' : 'for this month'}.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <WeeklyMessages
          editor={editor}
          overview={overview}
          weekStart={props.weekStart}
          clientId={clientId}
          onPick={(id) => {
            setClientId(id);
            const code = props.clients.find((c) => c.id === id)?.code;
            rememberClient(code);
            window.history.replaceState(null, '', `/reports?tab=weekly${code ? `&client=${code}` : ''}`);
          }}
          onChanged={() =>
            void loadMessagesOverview({ weekStart: props.weekStart }).then((res) => {
              if (res.ok) setOverview(res.data);
            })
          }
        />
      )}

      <UploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        clients={props.clients}
        clientId={uploadClient}
        months={months}
        onSaved={(row) => {
          setUploadOpen(false);
          setTab('monthly');
          setMonthFilter('all');
          setHighlight(row.id);
          // Show the row now; the refresh only confirms it.
          setReports((rs) => [row, ...rs.filter((x) => x.id !== row.id)]);
          rememberClient(row.clientCode);
          toast(`Report saved for ${row.clientName}${row.hidden ? ' · hidden from client' : ' · now in their portal Reports'}`);
          router.refresh();
        }}
      />

      <ConfirmDialog
        open={toDelete !== null}
        title={`Delete ${toDelete?.clientName ?? ''} ${toDelete?.month ?? ''} report?`}
        confirmLabel="Delete report"
        busyLabel="Deleting"
        danger
        onConfirm={() => (toDelete ? remove(toDelete) : true)}
        onClose={() => setToDelete(null)}
      >
        <p className="m-0">
          This removes the report from Cadence and from the client portal, and deletes the stored PDF. It cannot be undone.
        </p>
      </ConfirmDialog>
    </>
  );
}

function WeeklyMessages({
  editor,
  overview,
  weekStart,
  clientId,
  onPick,
  onChanged,
}: {
  editor: boolean;
  overview: MessagesOverview;
  weekStart: string;
  clientId: string | null;
  onPick: (id: string) => void;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const client = overview.find((c) => c.id === clientId) ?? overview[0];
  const [msg, setMsg] = useState<WeeklyMessageView | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const weekEnd = new Date(Date.parse(`${weekStart}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
  const range = weekRangeLabel(weekStart, weekEnd);

  const load = useCallback(async () => {
    if (!client) return;
    setLoading(true);
    const res = await getWeeklyMessage({ clientId: client.id, weekStart });
    setLoading(false);
    setEditing(false);
    setMsg(res.ok ? res.data : null);
  }, [client, weekStart]);
  useEffect(() => void load(), [load]);

  async function generate() {
    if (!client) return;
    setBusy(true);
    const res = await generateWeeklyMessage({ clientId: client.id, weekStart });
    setBusy(false);
    if (!res.ok) return toast(res.error, { tone: 'error' });
    setMsg(res.data);
    setEditing(false);
    toast(
      res.data.model === 'template'
        ? 'Checks done · message drafted from the standard template'
        : 'Pilot checked the work and drafted the message',
    );
    onChanged();
  }

  async function saveEdit() {
    if (!msg) return;
    setBusy(true);
    const res = await saveWeeklyMessage({ id: msg.id, body: draft });
    setBusy(false);
    if (!res.ok) return toast(res.fieldErrors?.body ?? res.error, { tone: 'error' });
    setMsg({ ...msg, body: draft.trim() });
    setEditing(false);
    toast('Message saved');
  }

  async function send() {
    if (!msg || !client) return;
    setBusy(true);
    const res = await sendWeeklyMessage({ id: msg.id });
    setBusy(false);
    if (!res.ok) return toast(res.error, { tone: 'error', duration: 7000 });
    setMsg({ ...msg, status: 'Sent', sentAt: new Date().toISOString() });
    toast(
      res.data.emailed
        ? `Emailed to ${client.name} and shown in their portal`
        : `Marked as sent for ${client.name} · no portal email or Resend key, so copy it into WhatsApp or email`,
    );
    onChanged();
  }

  async function copy() {
    if (!msg) return;
    try {
      await navigator.clipboard.writeText(editing ? draft : msg.body);
      toast('Copied to clipboard');
    } catch {
      toast('The browser blocked copying.', { tone: 'error' });
    }
  }

  return (
    <div className="rgrid">
      <div className="tbl-wrap max-h-[640px] overflow-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th>Client</th>
              <th style={{ width: 120 }}>Done this week</th>
              <th style={{ width: 150 }}>Message</th>
            </tr>
          </thead>
          <tbody>
            {overview.map((x) => (
              <tr key={x.id} className={cx('clk', x.id === client?.id && 'own')} onClick={() => onPick(x.id)} data-msgc={x.code}>
                <td className="font-semibold">
                  <button type="button" className="wtask" onClick={() => onPick(x.id)}>
                    {x.name}
                  </button>
                  <div className="text-[11px] font-normal text-muted">{x.code}</div>
                </td>
                <td>{x.doneThisWeek}</td>
                <td>
                  <StatusChip value={x.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {client ? (
        <section className="card">
          <div className="card-head">
            {client.name} · {range}
            <span className="flex-1" />
            <span className="cnote">Weekly message</span>
          </div>
          <div className="card-body">
            {loading ? (
              <p className="jt2">Loading</p>
            ) : msg ? (
              <>
                <div className="checks" id="genChecks">
                  {msg.checks.map((c) => (
                    <div key={c.key} className="ck">
                      <Check size={14} aria-hidden="true" />
                      <b>{c.label}</b>
                      <span>{c.detail}</span>
                    </div>
                  ))}
                </div>
                {editing ? (
                  <textarea
                    className="msgbox"
                    rows={12}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    aria-label="Weekly message"
                  />
                ) : (
                  <div className="msgbox" id="wMsg">
                    {msg.body}
                  </div>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button
                    variant="quiet"
                    disabled={!editor || busy}
                    onClick={() => void generate()}
                    icon={<RefreshCw size={13} aria-hidden="true" />}
                  >
                    Regenerate
                  </Button>
                  {editing ? (
                    <Button variant="quiet" disabled={busy} onClick={() => void saveEdit()}>
                      Save edit
                    </Button>
                  ) : (
                    <Button
                      variant="quiet"
                      disabled={!editor || busy}
                      onClick={() => {
                        setDraft(msg.body);
                        setEditing(true);
                      }}
                    >
                      Edit
                    </Button>
                  )}
                  <Button variant="quiet" onClick={() => void copy()}>
                    Copy
                  </Button>
                  <span className="flex-1" />
                  {msg.status === 'Sent' ? <StatusChip value="Sent" /> : null}
                  <Button variant="primary" disabled={!editor || busy || editing} onClick={() => void send()}>
                    Send to client
                  </Button>
                </div>
                <p className="jt2 mt-2">
                  {msg.model === 'template' ? 'Written from the standard template.' : `Written by Pilot (${msg.model}).`}
                </p>
              </>
            ) : (
              <div>
                <p className="jt2 mb-3">
                  Pilot reads this client&apos;s Tracker, the team&apos;s Weekly Tables, the proof links and the latest report, then drafts
                  a short update in your format. You check it before it goes out.
                </p>
                <Button
                  variant="primary"
                  id="genBtn"
                  disabled={!editor || busy}
                  onClick={() => void generate()}
                  icon={<RefreshCw size={13} aria-hidden="true" />}
                >
                  {busy ? 'Checking' : 'Generate with Pilot (checks Tracker, Weekly Tables, Live Links & Reports)'}
                </Button>
              </div>
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}
