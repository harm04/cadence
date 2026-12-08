'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button, ConfirmDialog } from '@/components/ui';
import { draftOffer, previewOffer, remindOffer, sendOffer, submitOffer, withdrawOffer } from '@/lib/actions/hiring/offers';
import { normaliseOfferFields } from '@/lib/hiring/offer';
import { formatRupees } from '@/lib/hiring/offerFormat';
import { OfferApproval } from './OfferApproval';
import { Pill, SenderBanner, fmtDay, useRun } from './shared';

export interface OfferVersion {
  id: string;
  version: number;
  status: string;
  fields: unknown;
  sent_at: string | null;
  responded_at: string | null;
  decline_reason: string | null;
}

const tone = (s: string) => (s === 'Accepted' ? 'ok' : s === 'Declined' || s === 'Withdrawn' || s === 'Expired' ? 'bad' : s === 'Pending approval' ? 'warn' : 'neutral');

/** What the form holds: numbers stay text while typing. */
export interface OfferForm {
  position: string;
  candidate_address: string;
  comp_label: 'Stipend' | 'Salary';
  comp_amount: string;
  joining_date: string;
  working_days_hours: string;
  probation_months: string;
  notice_days: string;
  acceptance_days: string;
  issue_date: string;
  expiry_date: string;
  signatory_name: string;
  signatory_title: string;
}

const fromStored = (raw: unknown, fallback: OfferForm): OfferForm => {
  const n = normaliseOfferFields(raw);
  if (n.legacy) return fallback;
  const t = (v: unknown, d: string) => (typeof v === 'string' && v ? v : d);
  const num = (v: unknown, d: string) => (typeof v === 'number' ? String(v) : d);
  return {
    position: t(n.position, fallback.position),
    candidate_address: t(n.candidate_address, fallback.candidate_address),
    comp_label: n.comp_label ?? fallback.comp_label,
    comp_amount: num(n.comp_amount, fallback.comp_amount),
    joining_date: t(n.joining_date, fallback.joining_date),
    working_days_hours: t(n.working_days_hours, fallback.working_days_hours),
    probation_months: num(n.probation_months, fallback.probation_months),
    notice_days: num(n.notice_days, fallback.notice_days),
    acceptance_days: num(n.acceptance_days, fallback.acceptance_days),
    issue_date: t(n.issue_date, fallback.issue_date),
    expiry_date: t(n.expiry_date, fallback.expiry_date),
    signatory_name: t(n.signatory_name, fallback.signatory_name),
    signatory_title: t(n.signatory_title, fallback.signatory_title),
  };
};

export function OfferBuilder({ applicationId, defaults, versions, admin, canManage, senderOk, missingSettings }: { applicationId: string; defaults: OfferForm; versions: OfferVersion[]; admin: boolean; canManage: boolean; senderOk: boolean; missingSettings: string[] }) {
  const router = useRouter();
  const { run, busy } = useRun();
  const latest = versions[0] ?? null;
  const editable = canManage && (!latest || latest.status === 'Draft' || ['Withdrawn', 'Declined', 'Expired'].includes(latest.status));
  const [f, setF] = useState<OfferForm>(latest && latest.status === 'Draft' ? fromStored(latest.fields, defaults) : defaults);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [previewMissing, setPreviewMissing] = useState<string[]>([]);
  const [withdraw, setWithdraw] = useState(false);
  const set = (k: keyof OfferForm, v: string) => setF((p) => ({ ...p, [k]: v }));
  const refresh = () => router.refresh();
  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl); }, [pdfUrl]);

  const payload = () => ({
    position: f.position,
    candidate_address: f.candidate_address,
    comp_label: f.comp_label,
    comp_amount: Number(f.comp_amount.replace(/[^\d]/g, '')) || 0,
    joining_date: f.joining_date,
    working_days_hours: f.working_days_hours,
    probation_months: Number(f.probation_months) || 0,
    notice_days: Number(f.notice_days) || 0,
    acceptance_days: Number(f.acceptance_days) || 0,
    issue_date: f.issue_date,
    expiry_date: f.expiry_date,
    signatory_name: f.signatory_name,
    signatory_title: f.signatory_title,
  });

  async function save(msg: string | undefined = 'Draft saved'): Promise<string | null> {
    const r = await run(() => draftOffer({ applicationId, fields: payload() }), msg);
    if (r) refresh();
    return r?.id ?? null;
  }

  async function preview() {
    let id = latest?.id ?? null;
    if (editable) id = await save(undefined);
    if (!id) return;
    const r = await run(() => previewOffer(id));
    if (!r) return;
    const bytes = Uint8Array.from(atob(r.pdfBase64), (c) => c.charCodeAt(0));
    setPdfUrl(URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })));
    setPreviewMissing(r.missing);
  }

  const field = (k: keyof OfferForm, label: string, type = 'text', extra?: React.ReactNode) => (
    <label className="fl">
      {label}
      <input className="inp" type={type} value={f[k]} disabled={!editable} onChange={(e) => set(k, e.target.value)} />
      {extra}
    </label>
  );
  const amount = Number(f.comp_amount.replace(/[^\d]/g, '')) || 0;

  return (
    <div className="grid gap-3" data-testid="offer-tab">
      <SenderBanner ready={senderOk} admin={admin} />
      {versions.length ? (
        <table className="tbl">
          <thead>
            <tr>
              <th>Version</th>
              <th>Status</th>
              <th>Compensation</th>
              <th>Sent</th>
              <th>Answered</th>
            </tr>
          </thead>
          <tbody>
            {versions.map((v) => {
              const n = normaliseOfferFields(v.fields);
              return (
                <tr key={v.id}>
                  <td>{v.version}</td>
                  <td>
                    <Pill tone={tone(v.status)}>{v.status}</Pill>
                    {v.decline_reason ? <div className="muted small">{v.decline_reason}</div> : null}
                  </td>
                  <td>{n.comp_amount ? `${n.comp_label ?? ''} ${formatRupees(n.comp_amount)}`.trim() : ''}</td>
                  <td>{fmtDay(v.sent_at)}</td>
                  <td>{fmtDay(v.responded_at)}</td>
                </tr>
              );
            })}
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
            {missingSettings.length ? (
              <div className="hb-banner" role="status" data-testid="offer-missing">
                The offer letter cannot be sent until these are set in Hiring settings, Offer letter: {missingSettings.join(', ')}.
              </div>
            ) : null}
            <div className="hb-grid2">
              {field('position', 'Position')}
              <label className="fl">
                Stipend or salary
                <select className="inp" value={f.comp_label} disabled={!editable} onChange={(e) => set('comp_label', e.target.value)}>
                  <option>Stipend</option>
                  <option>Salary</option>
                </select>
              </label>
              {field('comp_amount', 'Amount in rupees', 'text', amount ? <span className="muted small" data-testid="amount-preview">{formatRupees(amount)}</span> : undefined)}
              {field('joining_date', 'Joining date', 'date')}
              {field('working_days_hours', 'Working days and hours')}
              {field('probation_months', 'Probation (months)', 'number')}
              {field('notice_days', 'Notice period (days)', 'number')}
              {field('acceptance_days', 'Days to accept after issue', 'number')}
              {field('issue_date', 'Issue date', 'date')}
              {field('expiry_date', 'Offer valid until', 'date')}
              {field('signatory_name', 'Signatory name')}
              {field('signatory_title', 'Signatory title')}
            </div>
            <label className="fl">
              Candidate address
              <textarea className="ta" rows={3} value={f.candidate_address} disabled={!editable} onChange={(e) => set('candidate_address', e.target.value)} />
            </label>
            <div className="flex flex-wrap gap-2">
              {editable ? (
                <Button disabled={busy} onClick={() => void save()}>
                  Save draft
                </Button>
              ) : null}
              {editable || (latest && ['Pending approval', 'Approved'].includes(latest.status)) ? (
                <Button disabled={busy} onClick={() => void preview()}>
                  Preview PDF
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
                  disabled={busy || !senderOk || missingSettings.length > 0}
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

      {pdfUrl ? (
        <div className="grid gap-2" data-testid="offer-preview">
          {previewMissing.length ? <p className="muted small m-0">Shown with placeholders for: {previewMissing.join(', ')}.</p> : null}
          <iframe title="Offer letter PDF" data-testid="offer-pdf-frame" className="w-full" style={{ height: 560, border: '1px solid var(--line, #e2e5ec)', borderRadius: 6 }} src={pdfUrl} />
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
