'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, Lock, Plus, X } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Drawer } from '@/components/ui/Drawer';
import { StatusChip } from '@/components/ui/StatusChip';
import { StatusSelect } from '@/components/ui/StatusSelect';
import { Toggle } from '@/components/ui/Toggle';
import { useToast } from '@/components/ui/Toast';
import { cx } from '@/components/ui/cx';
import { usePresence } from '@/components/ui/usePresence';
import { useShell } from '@/components/shell/ShellContext';
import {
  addComment,
  addEvidenceLink,
  removeEvidenceLink,
  saveNotes,
  setAdminApproval,
  setClientVisible,
  setLeadApproval,
  setTrackerStatus,
} from '@/lib/actions/tracker';
import type { ActionResult } from '@/lib/actions/result';
import { can, type TrackerEntryResource } from '@/lib/auth/permissions';
import { formatDay, formatTimeIst } from '@/lib/domain/dates';
import { STATUS_OPTIONS, statusClass } from '@/lib/status';
import { describeActivity, type EntryDetail } from '@/lib/tracker/detail';
import { linkChip } from '@/lib/tracker/linkState';
import { weeklyTableLabel, type CellStatus } from '@/lib/tracker/model';
import type { DetailPatch, MutateCell } from './TrackerView';

interface TaskDrawerProps {
  open: boolean;
  detail: EntryDetail | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  /** Shows a change at once (optimistic), saves it, and applies the newest server answer. */
  onMutate: MutateCell;
}

const STATUS_MENU: ReadonlyArray<{ value: CellStatus; label: string; help: string }> = [
  { value: 'Due', label: 'Due', help: 'To do / not yet approved' },
  { value: 'Done', label: 'Done', help: 'Approved · shows on portal' },
  { value: 'NA', label: 'NA', help: 'Not needed for this client' },
  { value: null, label: 'Clear', help: 'Not marked yet' },
];

function stamp(iso: string): string {
  return `${formatDay(new Date(iso))}, ${formatTimeIst(iso)}`;
}

/** Jira-style task drawer, 452px on the right (spec 2.6). */
export function TaskDrawer({ open, detail, loading, error, onClose, onMutate }: TaskDrawerProps) {
  const { actor, user } = useShell();
  const { toast } = useToast();
  const [saving, setSaving] = useState(0);
  const [linkBusy, setLinkBusy] = useState(false);
  const [sending, setSending] = useState<Array<{ key: number; message: string }>>([]);
  const sendKey = useRef(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = usePresence(menuOpen, 140);
  const [adding, setAdding] = useState(false);
  const [newLink, setNewLink] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [comment, setComment] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);
  const entryId = detail?.entry.id ?? null;

  // Reset local inputs when another cell opens.
  useEffect(() => {
    setMenuOpen(false);
    setAdding(false);
    setNewLink('');
    setLinkError(null);
    setComment('');
    setSending([]);
  }, [entryId]);
  useEffect(() => {
    setNotes(detail?.entry.notes ?? '');
  }, [entryId, detail?.entry.notes]);

  useEffect(() => {
    if (!menuOpen) return;
    menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    function onDown(e: MouseEvent) {
      if (!menuRef.current?.parentElement?.contains(e.target as Node)) setMenuOpen(false);
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  /**
   * One drawer change (QA item 4): the screen updates at once, the save runs,
   * and only the newest answer for this cell is applied. A failure puts the
   * cell back and says why.
   */
  async function change(
    fn: () => Promise<ActionResult<EntryDetail>>,
    opts: { optimistic?: DetailPatch; success?: string; onFail?: (message: string) => void } = {},
  ): Promise<boolean> {
    setSaving((n) => n + 1);
    const res = await onMutate(fn, opts.optimistic);
    setSaving((n) => Math.max(0, n - 1));
    if (res.ok) {
      if (res.latest && opts.success) toast(opts.success);
      return true;
    }
    const message = res.fieldErrors?.url ?? res.error;
    if (opts.onFail) opts.onFail(message);
    else if (res.latest) toast(message, { tone: 'error', duration: 6000 });
    return false;
  }

  const patchEntry =
    (p: Partial<EntryDetail['entry']>): DetailPatch =>
    (d) => ({ ...d, entry: { ...d.entry, ...p } });

  const title = detail ? detail.task.title : loading ? 'Loading task' : 'Task';
  const eyebrow = detail ? (
    <span className="crumb">
      <span>{detail.client.code}</span>
      <span>/</span>
      <span className="key">{detail.task.code}</span>
      <span className="font-medium">
        · {detail.task.phaseCode} · {detail.task.phaseName}
      </span>
    </span>
  ) : null;

  if (!detail) {
    return (
      <Drawer open={open} onClose={onClose} title={title} eyebrow={eyebrow}>
        <div className="dr-loading" role="status">
          {error ?? 'Loading the task details.'}
        </div>
      </Drawer>
    );
  }

  const { entry, task, client, links, activity } = detail;
  const resource: TrackerEntryResource = { clientId: client.id, taskOwnerIds: task.owners.map((o) => o.id) };
  const isAdmin = can(actor, 'tracker.setStatus');
  const canLead = can(actor, 'tracker.setLeadApproval', resource);
  const canAddLink = can(actor, 'evidence.add', { kind: 'trackerEntry', ...resource });
  const leadOk = task.skipsLead || entry.leadApproval === 'Approved';

  function pickStatus(status: CellStatus) {
    setMenuOpen(false);
    void change(() => setTrackerStatus({ entryId: entry.id, status }), {
      optimistic: patchEntry({ status }),
      success: status ? `Status set to ${status}` : 'Status cleared',
    });
  }

  function onMenuKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      setMenuOpen(false);
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length];
      next?.focus();
    }
  }

  async function submitLink() {
    const url = newLink.trim();
    if (!url || linkBusy) return;
    setLinkError(null);
    setLinkBusy(true);
    // The typed link stays in the box until it is saved, so a rejected link can be fixed (QA item 21).
    const ok = await change(() => addEvidenceLink({ entryId: entry.id, url }), {
      success: 'Proof link added · checking it now',
      onFail: (message) => setLinkError(message),
    });
    setLinkBusy(false);
    if (ok) {
      setNewLink('');
      setAdding(false);
    }
  }

  async function submitComment() {
    const message = comment.trim();
    if (!message) return;
    // The comment shows at once as "Sending"; the box clears so Enter cannot send it twice.
    const key = ++sendKey.current;
    setSending((s) => [...s, { key, message }]);
    setComment('');
    const ok = await change(() => addComment({ entryId: entry.id, message }));
    setSending((s) => s.filter((x) => x.key !== key));
    if (!ok) setComment((c) => c || message);
  }

  function saveNotesIfChanged() {
    if (!isAdmin) return;
    if ((entry.notes ?? '') === notes.trim()) return;
    void change(() => saveNotes({ entryId: entry.id, notes }), { optimistic: patchEntry({ notes: notes.trim() || null }), success: 'Notes saved' });
  }

  const footer = isAdmin ? (
    <>
      <Button variant="quiet" disabled={entry.status === 'Due'} onClick={() => pickStatus('Due')}>
        Mark it as due
      </Button>
      <Button
        variant="quiet"
        disabled={entry.status === 'NA'}
        onClick={() => pickStatus('NA')}
        title="Sets this cell to NA, which removes it from the weekly tables"
      >
        Eliminate from table
      </Button>
      <div className="flex-1" />
      <Button
        variant="primary"
        disabled={entry.adminApproval === 'Approved' || !leadOk}
        title={leadOk ? 'Admin approval. Marks the Tracker Done.' : 'Needs Lead approval first'}
        onClick={() =>
          void change(() => setAdminApproval({ entryId: entry.id, value: 'Approved' }), {
            optimistic: patchEntry({ adminApproval: 'Approved', status: 'Done' }),
            success: 'Approved. Tracker marked Done.',
          })
        }
      >
        {'Approve → Done'}
      </Button>
    </>
  ) : (
    <span className="text-[11.5px] text-muted">
      {canLead ? 'You can set the Lead approval on this task.' : 'Read-only for team members'}
    </span>
  );

  return (
    <Drawer open={open} onClose={onClose} eyebrow={eyebrow} title={task.title} subtitle={`${client.name} · ${task.when}`} footer={footer}>
      <div className="stbar">
        <button
          type="button"
          className={cx('stbtn', statusClass(entry.status))}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          disabled={!isAdmin}
          onClick={() => setMenuOpen((o) => !o)}
          aria-label={`Tracker status: ${entry.status ?? 'Not marked'}`}
        >
          {entry.status ?? 'Not marked'}
          {isAdmin ? <ChevronDown size={11} strokeWidth={3} aria-hidden="true" /> : <Lock size={11} aria-hidden="true" />}
        </button>
        {isAdmin ? (
          <span className="text-[11.5px] text-muted" role="status">
            {saving > 0 ? 'Saving' : 'Click to change status'}
          </span>
        ) : null}
        {menu.mounted ? (
          <div className="stmenu pop" data-state={menu.state} role="menu" ref={menuRef} onKeyDown={onMenuKey}>
            {STATUS_MENU.map((m) => (
              <button key={m.label} type="button" role="menuitem" onClick={() => pickStatus(m.value)}>
                <StatusChip value={m.value === null ? null : m.value} />
                <span>{m.help}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {!isAdmin ? (
        <div className="info">
          <Lock size={14} aria-hidden="true" className="mt-px flex-none" />
          <span>
            View only. Only an <b>Admin</b> can change status or approvals.
            {canLead ? ' You can set the Lead approval on clients assigned to you.' : null}
          </span>
        </div>
      ) : null}

      <div className="dgrid">
        <div className="k">Assignee</div>
        <div>
          {task.owners.map((o) => (
            <Avatar key={o.id} name={o.short} color={o.color} size="sm" />
          ))}
          <span className="font-semibold">{task.owner}</span>
        </div>
        <div className="k">Phase</div>
        <div>
          {task.phaseCode} · {task.phaseName}
        </div>
        <div className="k">Due window</div>
        <div>
          {formatDay(entry.startDate, false)} - {formatDay(entry.dueDate)}
          <span className="text-muted">· deadline {formatDay(entry.dueDate, false)}</span>
        </div>
        <div className="k">Lead</div>
        <div>
          <StatusSelect
            value={entry.leadApproval}
            options={STATUS_OPTIONS.lead}
            label="Lead approval"
            disabled={!canLead}
            onChange={(v) => {
              const value = v as 'Pending' | 'Approved' | 'Redo' | null;
              void change(() => setLeadApproval({ entryId: entry.id, value }), {
                optimistic: patchEntry({ leadApproval: value }),
                success: 'Lead approval saved',
              });
            }}
          />
          {task.skipsLead ? <span className="text-[11.5px] text-muted">Not needed: owned by Admin</span> : null}
          {entry.leadApprovedBy ? <span className="text-[11.5px] text-muted">by {entry.leadApprovedBy}</span> : null}
        </div>
        <div className="k">Admin</div>
        <div>
          <StatusSelect
            value={entry.adminApproval}
            options={STATUS_OPTIONS.admin}
            label="Admin approval"
            disabled={!isAdmin}
            onChange={(v) => {
              const value = v as 'Approved' | 'Redo' | null;
              void change(() => setAdminApproval({ entryId: entry.id, value }), {
                optimistic: patchEntry(value === 'Approved' ? { adminApproval: value, status: 'Done' } : { adminApproval: value }),
                success: 'Admin approval saved',
              });
            }}
          />
          <span className="text-[11.5px] text-muted">{leadOk ? 'Approved marks the Tracker Done' : 'Needs Lead approval first'}</span>
        </div>
        <div className="k">Client-visible</div>
        <div>
          <Toggle
            checked={entry.clientVisible}
            label={`Show on the ${client.name} portal`}
            disabled={!isAdmin}
            onChange={(visible) =>
              void change(() => setClientVisible({ entryId: entry.id, visible }), {
                optimistic: patchEntry({ clientVisible: visible }),
                success: visible ? `Shown on the ${client.name} portal when Done` : `Hidden from the ${client.name} portal`,
              })
            }
          />
          <span className="text-[11.5px] text-muted">
            {entry.clientVisible ? 'Shown on this client’s portal when Done' : 'Internal only for this client'}
          </span>
        </div>
        <div className="k">Weekly table</div>
        <div>{entry.status === 'NA' ? 'Not on a weekly table (NA)' : weeklyTableLabel(task.owner, entry.dueDate)}</div>
      </div>

      <div className="dsec">Evidence links · {links.length}</div>
      <div className="evl">
        {links.map((l) => {
          const chip = linkChip(l.httpStatus);
          const cls = chip.state === 'broken' ? 'bad' : chip.state === 'ok' ? '' : 'unk';
          const canRemove = can(actor, 'evidence.remove', { addedBy: l.addedBy, target: { kind: 'trackerEntry', ...resource } });
          return (
            <div key={l.id} className="evc">
              <span className={cx('d', cls)} aria-hidden="true" />
              <a className="u" href={l.url} target="_blank" rel="noopener noreferrer nofollow" title={l.url}>
                {l.url}
              </a>
              <span
                className={cx('code', cls)}
                title={chip.hint ?? (l.lastCheckedAt ? `Checked ${stamp(l.lastCheckedAt)}` : 'Not checked yet')}
              >
                {chip.text}
              </span>
              {canRemove ? (
                <button
                  type="button"
                  className="rm"
                  aria-label={`Remove link ${l.url}`}
                  title="Remove link"
                  onClick={() =>
                    void change(() => removeEvidenceLink({ linkId: l.id }), {
                      optimistic: (d) => ({ ...d, links: d.links.filter((x) => x.id !== l.id) }),
                      success: 'Proof link removed',
                    })
                  }
                >
                  <X size={13} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          );
        })}
        {links.length === 0 && !canAddLink ? <div className="text-[11.5px] text-muted">No proof links yet.</div> : null}
        {canAddLink ? (
          adding ? (
            <div className="addrow">
              <input
                autoFocus
                type="url"
                inputMode="url"
                value={newLink}
                placeholder="Paste a proof link and press Enter"
                aria-label="New proof link"
                aria-invalid={linkError ? true : undefined}
                aria-describedby={linkError ? 'drawer-link-error' : undefined}
                readOnly={linkBusy}
                onChange={(e) => {
                  setNewLink(e.target.value);
                  setLinkError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void submitLink();
                  }
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setAdding(false);
                  }
                }}
              />
              <Button size="sm" variant="primary" disabled={linkBusy || !newLink.trim()} onClick={() => void submitLink()}>
                {linkBusy ? 'Adding' : 'Add'}
              </Button>
              <Button
                size="sm"
                variant="quiet"
                disabled={linkBusy}
                onClick={() => {
                  setAdding(false);
                  setLinkError(null);
                }}
              >
                Cancel
              </Button>
            </div>
          ) : (
            <Button
              size="sm"
              variant="quiet"
              className="linkadd"
              icon={<Plus size={12} aria-hidden="true" />}
              onClick={() => {
                setLinkError(null);
                setAdding(true);
              }}
            >
              Add link
            </Button>
          )
        ) : null}
        {linkError ? (
          <div className="err" role="alert" id="drawer-link-error">
            {linkError}
          </div>
        ) : null}
      </div>

      <div className="dsec">Description / notes</div>
      <textarea
        className="ta"
        value={notes}
        readOnly={!isAdmin}
        aria-label="Notes"
        placeholder={isAdmin ? 'Add notes for the team' : 'No notes'}
        onChange={(e) => setNotes(e.target.value)}
        onBlur={saveNotesIfChanged}
      />

      <div className="dsec">Activity</div>
      <div className="cmt">
        <Avatar name={user.shortName} color={user.avatarColor} size="sm" />
        <input
          className="inp"
          value={comment}
          placeholder="Add a comment…"
          aria-label="Add a comment"
          maxLength={2000}
          onChange={(e) => setComment(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submitComment();
            }
          }}
        />
        <Button size="sm" disabled={!comment.trim()} onClick={() => void submitComment()}>
          Send
        </Button>
      </div>
      <div>
        {activity.length === 0 && sending.length === 0 ? <div className="text-[11.5px] text-muted">No activity yet.</div> : null}
        {sending.map((p) => (
          <div key={`s${p.key}`} className="act pending" aria-busy="true">
            <Avatar name={user.shortName} color={user.avatarColor} size="sm" />
            <div className="min-w-0">
              <b>{user.shortName}</b> commented <b className="msg font-normal">&quot;{p.message}&quot;</b>
              <small>Sending</small>
            </div>
          </div>
        ))}
        {activity.map((a) => {
          const d = describeActivity(a);
          const who = a.actor ?? 'System';
          return (
            <div key={a.id} className="act">
              <Avatar name={who} color={a.actorColor} size="sm" />
              <div className="min-w-0">
                <b>{who}</b> {d.text}{' '}
                {d.value ? (
                  <b className={a.action === 'comment' ? 'msg font-normal' : 'msg'}>{a.action === 'comment' ? `"${d.value}"` : d.value}</b>
                ) : null}
                {d.tail ?? null}
                <small>{stamp(a.createdAt)}</small>
              </div>
            </div>
          );
        })}
      </div>
    </Drawer>
  );
}
