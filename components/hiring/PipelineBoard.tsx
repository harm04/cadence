'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, ConfirmDialog, Modal, Segmented, useToast } from '@/components/ui';
import { addTags } from '@/lib/actions/hiring/candidates';
import { prepareBulkSend } from '@/lib/actions/hiring/email';
import type { Prepared } from '@/lib/actions/hiring/emailCore';
import { bulkMove, moveApplication, rejectApplications, undoReject } from '@/lib/actions/hiring/pipeline';
import { BulkEmailComposer, type TemplateOption } from './BulkEmailComposer';
import { CandidateCard } from './CandidateCard';
import { CandidateList } from './CandidateList';
import { RecipientConfirm } from './RecipientConfirm';
import { HiringNav, SenderBanner, useRun } from './shared';
import type { PipeApp, PipeStage } from './types';

export const REJECT_REASONS = ['Not a fit for the role', 'Experience does not match', 'Salary expectations too high', 'Notice period too long', 'Position filled', 'Candidate withdrew', 'No response', 'Other'];

interface Props {
  opening: { id: string; title: string; status: string };
  stages: PipeStage[];
  apps: PipeApp[];
  templates: TemplateOption[];
  canMove: boolean;
  admin: boolean;
  senderOk: boolean;
  rejectionDelayHours: number;
  /** From a Pilot draft link: open the composer with these candidates. */
  compose?: { kind: string; ids: string[] } | null;
}

export function PipelineBoard({ opening, stages, apps, templates, canMove, admin, senderOk, rejectionDelayHours, compose }: Props) {
  const router = useRouter();
  const { run, busy } = useRun();
  const [view, setView] = useState<'board' | 'list'>('board');
  const [sel, setSel] = useState<Set<string>>(new Set(compose?.ids ?? []));
  const [over, setOver] = useState<string | null>(null);
  const [confirmMove, setConfirmMove] = useState<{ ids: string[]; stage: PipeStage } | null>(null);
  const [emailOpen, setEmailOpen] = useState(Boolean(compose?.ids.length));
  const [rejectOpen, setRejectOpen] = useState(false);
  const [tagOpen, setTagOpen] = useState(false);
  const [tagText, setTagText] = useState('');
  const ids = [...sel];

  const visible = apps.filter((a) => a.status !== 'Rejected' || stages.find((s) => s.id === a.stageId)?.kind === 'rejected');
  const toggle = (id: string, on: boolean) => setSel((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const toggleAll = (list: string[], on: boolean) => setSel((s) => { const n = new Set(s); for (const i of list) if (on) n.add(i); else n.delete(i); return n; });

  async function doMove(list: string[], stage: PipeStage) {
    if (stage.kind === 'rejected') {
      setSel(new Set(list));
      setRejectOpen(true);
      return;
    }
    if (stage.kind === 'offer' || stage.kind === 'hired') {
      setConfirmMove({ ids: list, stage });
      return;
    }
    const r = await run(() => (list.length === 1 ? moveApplication(list[0]!, stage.id) : bulkMove(list, stage.id)), `Moved to ${stage.name}`);
    if (r) {
      setSel(new Set());
      router.refresh();
    }
  }

  function exportCsv() {
    const rows = apps.filter((a) => sel.has(a.id));
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const stageName = new Map(stages.map((s) => [s.id, s.name]));
    const text = ['Name,Email,Stage,Company,Source,Tags', ...rows.map((a) => [a.name, a.email ?? '', stageName.get(a.stageId) ?? '', a.company ?? '', a.source ?? '', a.tags.join(' ')].map(esc).join(','))].join('\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    const el = document.createElement('a');
    el.href = url;
    el.download = 'candidates.csv';
    el.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="grid gap-3">
      <HiringNav admin={admin} current="/hiring" />
      <SenderBanner ready={senderOk} admin={admin} />
      <div className="toolbar">
        <Segmented
          label="View"
          value={view}
          onChange={(v) => setView(v)}
          options={[
            { value: 'board', label: 'Board' },
            { value: 'list', label: 'List' },
          ]}
        />
        <span className="muted">{opening.status}</span>
        <span style={{ flex: 1 }} />
        {admin ? (
          <>
            <Link className="btn btn-sm" href={`/hiring/import?opening=${opening.id}`}>
              Import candidates
            </Link>
            <Link className="btn btn-sm" href={`/hiring/openings/${opening.id}/edit`}>
              Edit opening
            </Link>
          </>
        ) : null}
      </div>

      {view === 'board' ? (
        <div className="hb-board" data-testid="pipeline-board">
          {stages.map((s) => {
            const col = visible.filter((a) => a.stageId === s.id);
            return (
              <section
                key={s.id}
                className="hb-col"
                aria-label={s.name}
                data-over={over === s.id}
                onDragOver={(e) => {
                  if (!canMove) return;
                  e.preventDefault();
                  setOver(s.id);
                }}
                onDragLeave={() => setOver(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setOver(null);
                  const id = e.dataTransfer.getData('text/plain');
                  const app = apps.find((a) => a.id === id);
                  if (app && app.stageId !== s.id && canMove) void doMove(sel.has(id) ? ids : [id], s);
                }}
              >
                <div className="hb-col-h">
                  <span>{s.name}</span>
                  <span className="muted">{col.length}</span>
                </div>
                <div className="hb-col-b">
                  {col.map((a) => (
                    <div key={a.id}>
                      <CandidateCard app={a} stage={s} selected={sel.has(a.id)} onSelect={(on) => toggle(a.id, on)} canMove={canMove} />
                      {canMove ? (
                        <select className="inp" style={{ marginTop: 4, fontSize: 11 }} aria-label={`Move ${a.name} to`} value="" onChange={(e) => { const t = stages.find((x) => x.id === e.target.value); if (t) void doMove([a.id], t); }}>
                          <option value="">Move to...</option>
                          {stages.filter((x) => x.id !== a.stageId).map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.name}
                            </option>
                          ))}
                        </select>
                      ) : null}
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <CandidateList apps={apps} stages={stages} selected={sel} onToggle={toggle} onToggleAll={toggleAll} canMove={canMove} />
      )}

      {sel.size ? (
        <div className="hb-bulk" role="toolbar" aria-label="Bulk actions" data-testid="bulk-bar">
          <strong>{sel.size} selected</strong>
          <select className="inp" aria-label="Move selected to" style={{ maxWidth: 170 }} value="" onChange={(e) => { const t = stages.find((x) => x.id === e.target.value); if (t) void doMove(ids, t); }}>
            <option value="">Move to...</option>
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <Button size="sm" onClick={() => setEmailOpen(true)}>
            Email
          </Button>
          <Button size="sm" onClick={() => setRejectOpen(true)}>
            Reject
          </Button>
          <Button size="sm" onClick={() => setTagOpen(true)}>
            Tag
          </Button>
          <Button size="sm" onClick={exportCsv}>
            Export
          </Button>
          <Button size="sm" variant="quiet" onClick={() => setSel(new Set())}>
            Clear
          </Button>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmMove !== null}
        title={`Move to ${confirmMove?.stage.name ?? ''}?`}
        confirmLabel="Move"
        busyLabel="Moving"
        onClose={() => setConfirmMove(null)}
        onConfirm={async () => {
          if (!confirmMove) return;
          const r = await run(() => (confirmMove.ids.length === 1 ? moveApplication(confirmMove.ids[0]!, confirmMove.stage.id) : bulkMove(confirmMove.ids, confirmMove.stage.id)), `Moved to ${confirmMove.stage.name}`);
          if (!r) return false;
          setSel(new Set());
          router.refresh();
        }}
      >
        {confirmMove?.ids.length} candidate{confirmMove?.ids.length === 1 ? '' : 's'} will move to {confirmMove?.stage.name}. This is logged in their history.
      </ConfirmDialog>

      <BulkEmailComposer initialKind={compose?.kind} open={emailOpen} onClose={() => setEmailOpen(false)} applicationIds={ids} templates={templates} senderOk={senderOk} admin={admin} onDone={() => { setSel(new Set()); router.refresh(); }} />

      <RejectModal
        open={rejectOpen}
        onClose={() => setRejectOpen(false)}
        ids={ids}
        template={templates.find((t) => t.kind === 'rejection') ?? null}
        senderOk={senderOk}
        delayHours={rejectionDelayHours}
        onDone={() => { setSel(new Set()); router.refresh(); }}
      />

      <Modal open={tagOpen} onClose={() => setTagOpen(false)} title={`Tag ${sel.size} candidate${sel.size === 1 ? '' : 's'}`} width={420}>
        <div className="grid gap-3">
          <label className="fl">
            Tags (comma separated)
            <input className="inp" value={tagText} onChange={(e) => setTagText(e.target.value)} />
          </label>
          <Button
            variant="primary"
            disabled={busy || !tagText.trim()}
            onClick={async () => {
              const candidateIds = apps.filter((a) => sel.has(a.id)).map((a) => a.candidateId);
              const r = await run(() => addTags(candidateIds, tagText.split(',').map((t) => t.trim()).filter(Boolean)), 'Tags added');
              if (r) {
                setTagOpen(false);
                setTagText('');
                router.refresh();
              }
            }}
          >
            Add tags
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function RejectModal({ open, onClose, ids, template, senderOk, delayHours, onDone }: { open: boolean; onClose: () => void; ids: string[]; template: TemplateOption | null; senderOk: boolean; delayHours: number; onDone: () => void }) {
  const { run, busy } = useRun();
  const { toast } = useToast();
  const [reason, setReason] = useState(REJECT_REASONS[0]!);
  const [other, setOther] = useState('');
  const [email, setEmail] = useState(true);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const sendEmail = email && senderOk && template !== null;
  const finalReason = reason === 'Other' ? other.trim() : reason;

  async function go(token?: string) {
    const r = await run(() => rejectApplications({ ids, reason: finalReason, sendEmail, confirmToken: token }));
    if (!r) return;
    const batch = r.batchId;
    const msg = r.queued ? `Rejected ${r.rejected}. ${r.queued} email${r.queued === 1 ? '' : 's'} ${delayHours ? `queued for ${delayHours} hours` : 'sent'}.` : `Rejected ${r.rejected}.`;
    setPrepared(null);
    onDone();
    onClose();
    // The Undo stays on screen for a while: the emails are held until the delay ends.
    toast(msg, {
      duration: 15_000,
      action: batch
        ? {
            label: 'Undo',
            onClick: () => {
              void undoReject(batch).then((u) => {
                if (u.ok) {
                  toast(`Restored ${u.data.restored}${u.data.cancelled ? `, ${u.data.cancelled} email${u.data.cancelled === 1 ? '' : 's'} cancelled` : ''}${u.data.alreadySent ? `, ${u.data.alreadySent} already sent` : ''}.`);
                  onDone();
                } else toast(u.error, { tone: 'error' });
              });
            },
          }
        : undefined,
    });
  }

  async function review() {
    if (!finalReason) return;
    if (!sendEmail) return void (await go());
    const p = await run(() => prepareBulkSend({ applicationIds: ids, templateId: template!.id, sendAfterHours: delayHours }));
    if (p) setPrepared(p);
  }

  return (
    <Modal open={open} onClose={onClose} title={`Reject ${ids.length} candidate${ids.length === 1 ? '' : 's'}`} width={760}>
      {prepared ? (
        <RecipientConfirm prepared={prepared} busy={busy} confirmLabel={`Reject and queue ${prepared.recipients.length} email${prepared.recipients.length === 1 ? '' : 's'}`} onConfirm={() => void go(prepared.confirmToken)} onBack={() => setPrepared(null)} />
      ) : (
        <div className="grid gap-3">
          <label className="fl">
            Reason
            <select className="inp" value={reason} onChange={(e) => setReason(e.target.value)}>
              {REJECT_REASONS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          {reason === 'Other' ? (
            <label className="fl">
              Say why
              <input className="inp" value={other} maxLength={200} onChange={(e) => setOther(e.target.value)} />
            </label>
          ) : null}
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={email} disabled={!senderOk} onChange={(e) => setEmail(e.target.checked)} /> Send the rejection email
            {delayHours ? ` (held for ${delayHours} hours, undo any time before)` : ' (sent right away)'}
          </label>
          {!senderOk ? <p className="muted small m-0">Hiring emails are off until a hiring sender is verified. The candidates will be rejected without an email.</p> : null}
          <div className="flex gap-2">
            <Button variant="primary" disabled={busy || !finalReason} onClick={() => void review()}>
              {sendEmail ? 'Review recipients' : 'Reject'}
            </Button>
            <Button onClick={onClose}>Cancel</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
