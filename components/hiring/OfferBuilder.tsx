'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, ConfirmDialog } from '@/components/ui';
import { draftOffer, previewOffer, remindOffer, sendOffer, submitOffer, withdrawOffer } from '@/lib/actions/hiring/offers';
import type { OfferFields } from '@/lib/hiring/offer';
import { OfferApproval } from './OfferApproval';
import { Pill, SenderBanner, fmtDay, useRun } from './shared';

export interface OfferVersion {
  id: string;
  version: number;
  status: string;
  fields: OfferFields;
  sent_at: string | null;
  responded_at: string | null;
  decline_reason: string | null;
}

const tone = (s: string) => (s === 'Accepted' ? 'ok' : s === 'Declined' || s === 'Withdrawn' || s === 'Expired' ? 'bad' : s === 'Pending approval' ? 'warn' : 'neutral');

export function OfferBuilder({ applicationId, defaults, versions, admin, canManage, senderOk }: { applicationId: string; defaults: OfferFields; versions: OfferVersion[]; admin: boolean; canManage: boolean; senderOk: boolean }) {
  const router = useRouter();
  const { run, busy } = useRun();
  const latest = versions[0] ?? null;
  const editable = canManage && (!latest || latest.status === 'Draft' || ['Withdrawn', 'Declined', 'Expired'].includes(latest.status));
  const [f, setF] = useState<OfferFields>(latest && latest.status === 'Draft' ? latest.fields : defaults);
  const [prev, setPrev] = useState<{ text: string; pdf: string } | null>(null);
  const [withdraw, setWithdraw] = useState(false);
  const set = (k: keyof OfferFields, v: string) => setF((p) => ({ ...p, [k]: v }));
  const refresh = () => router.refresh();

  async function save(): Promise<string | null> {
    const r = await run(() => draftOffer({ applicationId, fields: f }), 'Draft saved');
    if (r) refresh();
    return r?.id ?? null;
  }

  const field = (k: keyof OfferFields, label: string, type = 'text') => (
    <label className="fl">
      {label}
      <input className="inp" type={type} value={f[k]} disabled={!editable} onChange={(e) => set(k, e.target.value)} />
    </label>
  );

  return (
    <div className="grid gap-3" data-testid="offer-tab">
      <SenderBanner ready={senderOk} admin={admin} />
      {versions.length ? (
        <table className="tbl">
          <thead>
            <tr>
              <th>Version</th>
              <th>Status</th>
              <th>CTC</th>
              <th>Sent</th>
              <th>Answered</th>
            </tr>
          </thead>
          <tbody>
            {versions.map((v) => (
              <tr key={v.id}>
                <td>{v.version}</td>
                <td>
                  <Pill tone={tone(v.status)}>{v.status}</Pill>
                  {v.decline_reason ? <div className="muted small">{v.decline_reason}</div> : null}
                </td>
                <td>{v.fields.ctc}</td>
                <td>{fmtDay(v.sent_at)}</td>
                <td>{fmtDay(v.responded_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted m-0">No offer yet.</p>
      )}

      {admin && latest?.status === 'Pending approval' ? <OfferApproval offerId={latest.id} version={latest.version} /> : null}

      {canManage ? (
        <section className="card" aria-labelledby="ob-h">
          <div className="card-head">
            <h3 id="ob-h">{editable ? (latest?.status === 'Draft' ? `Draft, version ${latest.version}` : 'New offer') : `Version ${latest?.version} is ${latest?.status.toLowerCase()}`}</h3>
          </div>
          <div className="card-body grid gap-3">
            <div className="hb-grid2">
              {field('job_title', 'Job title')}
              {field('ctc', 'Annual CTC')}
              {field('joining_date', 'Joining date', 'date')}
              {field('location', 'Location')}
              {field('reporting_to', 'Reporting to')}
              {field('probation', 'Probation')}
              {field('expiry_date', 'Offer valid until', 'date')}
            </div>
            <div className="flex flex-wrap gap-2">
              {editable ? (
                <Button disabled={busy} onClick={() => void save()}>
                  Save draft
                </Button>
              ) : null}
              {latest && ['Draft', 'Pending approval', 'Approved'].includes(latest.status) ? (
                <Button
                  disabled={busy}
                  onClick={async () => {
                    const r = await run(() => previewOffer(latest.id));
                    if (r) setPrev({ text: r.text, pdf: r.pdfBase64 });
                  }}
                >
                  Preview letter
                </Button>
              ) : null}
              {editable && latest?.status === 'Draft' ? (
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={async () => {
                    const id = await save();
                    if (!id) return;
                    const r = await run(() => submitOffer(id), 'Sent for approval');
                    if (r !== null) refresh();
                  }}
                >
                  Submit for approval
                </Button>
              ) : null}
              {latest?.status === 'Approved' ? (
                <Button
                  variant="primary"
                  disabled={busy || !senderOk}
                  onClick={async () => {
                    const r = await run(() => sendOffer(latest.id), 'Offer sent');
                    if (r) refresh();
                  }}
                >
                  Send offer
                </Button>
              ) : null}
              {latest?.status === 'Sent' ? (
                <Button
                  disabled={busy || !senderOk}
                  onClick={async () => {
                    const r = await run(() => remindOffer(latest.id), 'Reminder sent');
                    if (r !== null) refresh();
                  }}
                >
                  Send reminder
                </Button>
              ) : null}
              {latest && ['Draft', 'Pending approval', 'Approved', 'Sent'].includes(latest.status) ? <Button onClick={() => setWithdraw(true)}>Withdraw</Button> : null}
            </div>
            {!editable && latest && ['Pending approval', 'Approved', 'Sent'].includes(latest.status) ? <p className="muted small m-0">To change the terms, withdraw this version and start a new one.</p> : null}
          </div>
        </section>
      ) : null}

      {prev ? (
        <div className="grid gap-2" data-testid="offer-preview">
          <div className="hb-pre">{prev.text}</div>
          <iframe title="Offer letter PDF" className="w-full" style={{ height: 420, border: '1px solid var(--line, #e2e5ec)', borderRadius: 6 }} src={`data:application/pdf;base64,${prev.pdf}`} />
        </div>
      ) : null}

      <ConfirmDialog
        open={withdraw}
        title="Withdraw this offer?"
        confirmLabel="Withdraw"
        busyLabel="Withdrawing"
        danger
        onClose={() => setWithdraw(false)}
        onConfirm={async () => {
          if (!latest) return;
          const r = await run(() => withdrawOffer(latest.id), 'Offer withdrawn');
          if (r === null) return false;
          refresh();
        }}
      >
        The candidate&apos;s link stops working right away. You can draft a new version after.
      </ConfirmDialog>
    </div>
  );
}
