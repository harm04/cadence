'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Button, ConfirmDialog } from '@/components/ui';
import {
  getOfferImageUrl,
  previewOfferLetterSample,
  removeOfferImage,
  resetOfferWording,
  saveOfferLetterDetails,
  saveOfferWording,
  uploadOfferImage,
} from '@/lib/actions/hiring/offerSettings';
import { DEFAULT_WORDING, OFFER_TOKENS, TOKEN_LABELS, wordingProblems, type Wording } from '@/lib/hiring/offerWording';
import { insertAtCursor } from './insertAtCursor';
import { fmtDay, useRun } from './shared';

export interface OfferSettingsView {
  company_name: string;
  company_email: string;
  company_phone: string;
  company_address: string;
  company_website: string;
  signatory_name: string;
  signatory_title: string;
  default_comp_label: 'Stipend' | 'Salary';
  default_working_days_hours: string;
  default_probation_months: number;
  default_notice_days: number;
  default_acceptance_days: number;
  has_logo: boolean;
  has_signature: boolean;
  images_updated_at: string | null;
  wording: Wording;
}

function ImageCard({ kind, label, has, updated, onChanged }: { kind: 'logo' | 'signature'; label: string; has: boolean; updated: string | null; onChanged: () => void }) {
  const { run, busy } = useRun();
  const [url, setUrl] = useState<string | null>(null);
  const [stamp, setStamp] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!has) return void setUrl(null);
    let live = true;
    void getOfferImageUrl(kind).then((r) => live && r.ok && setUrl(r.data.url));
    return () => {
      live = false;
    };
  }, [has, kind, stamp]);
  async function upload(file: File) {
    const fd = new FormData();
    fd.set('kind', kind);
    fd.set('file', file);
    const r = await run(() => uploadOfferImage(fd), `${label} saved`);
    if (r) {
      setStamp((n) => n + 1);
      onChanged();
    }
    if (input.current) input.current.value = '';
  }
  return (
    <div className="grid gap-2" data-testid={`image-${kind}`}>
      <strong>{label}</strong>
      {has && url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={`${label} thumbnail`} style={{ maxWidth: 160, maxHeight: 90, objectFit: 'contain', border: '1px solid #e5e5e5', background: '#fff' }} />
      ) : (
        <span className="muted small">{has ? 'Loading' : 'Not uploaded yet.'}</span>
      )}
      {has && updated ? <span className="muted small">Updated {fmtDay(updated)}</span> : null}
      <input ref={input} type="file" accept="image/png,image/jpeg" aria-label={`${has ? 'Replace' : 'Upload'} ${label.toLowerCase()}`} data-testid={`file-${kind}`} onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
      <span className="muted small">PNG or JPEG, up to 1 MB, at least 100 by 100 pixels. A PNG keeps its transparency.</span>
      {has ? (
        <div>
          <Button
            size="sm"
            disabled={busy}
            onClick={async () => {
              const r = await run(() => removeOfferImage(kind), `${label} removed`);
              if (r !== null) onChanged();
            }}
          >
            Remove
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function OfferLetterSettings({ initial }: { initial: OfferSettingsView }) {
  const router = useRouter();
  const { run, busy } = useRun();
  const [v, setV] = useState(initial);
  const [w, setW] = useState<Wording>(initial.wording);
  // After an image upload or removal the page refreshes: take the new image state without touching what is being typed.
  useEffect(() => {
    setV((p) => ({ ...p, has_logo: initial.has_logo, has_signature: initial.has_signature, images_updated_at: initial.images_updated_at }));
  }, [initial.has_logo, initial.has_signature, initial.images_updated_at]);
  const [resetOpen, setResetOpen] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [previewNote, setPreviewNote] = useState('');
  const last = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const problems = wordingProblems(w);
  const refresh = () => router.refresh();

  // live preview: rebuilt shortly after the wording stops changing
  const wKey = JSON.stringify(w);
  useEffect(() => {
    if (problems.length) return;
    const t = setTimeout(() => {
      void previewOfferLetterSample(JSON.parse(wKey) as Wording).then((r) => {
        if (!r.ok) return void setPreviewNote(r.error);
        const bytes = Uint8Array.from(atob(r.data.pdfBase64), (c) => c.charCodeAt(0));
        setPdfUrl((old) => {
          if (old) URL.revokeObjectURL(old);
          return URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
        });
        setPreviewNote(r.data.missing.length ? `Shown with placeholders for: ${r.data.missing.join(', ')}.` : '');
      });
    }, 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wKey, v.has_logo, v.has_signature, v.images_updated_at]);

  const setStr = (k: keyof Wording) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setW((p) => ({ ...p, [k]: e.target.value }));
  const track = { onFocus: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => void (last.current = e.target) };
  const moveTerm = (i: number, d: -1 | 1) =>
    setW((p) => {
      const t = [...p.terms];
      const j = i + d;
      if (j < 0 || j >= t.length) return p;
      [t[i], t[j]] = [t[j]!, t[i]!];
      return { ...p, terms: t };
    });
  const txt = (k: keyof Omit<Wording, 'terms' | 'sign_off'>, label: string, area = false) => (
    <label className="fl">
      {label}
      {area ? <textarea className="ta" rows={3} value={w[k]} onChange={setStr(k)} {...track} /> : <input className="inp" value={w[k]} onChange={setStr(k)} {...track} />}
    </label>
  );

  return (
    <section className="card" aria-labelledby="ol-h" data-testid="offer-letter-settings">
      <div className="card-head">
        <h2 id="ol-h">Offer letter</h2>
      </div>
      <form
        className="card-body grid gap-3"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const d = { company_name: v.company_name, company_email: v.company_email, company_phone: v.company_phone, company_address: v.company_address, company_website: v.company_website, signatory_name: v.signatory_name, signatory_title: v.signatory_title, default_comp_label: v.default_comp_label, default_working_days_hours: v.default_working_days_hours, default_probation_months: v.default_probation_months, default_notice_days: v.default_notice_days, default_acceptance_days: v.default_acceptance_days };
          const r = await run(() => saveOfferLetterDetails(d), 'Offer letter details saved');
          if (r !== null) refresh();
        }}
      >
        <strong>Company details</strong>
        <div className="hb-grid2">
          <label className="fl">
            Company name
            <input className="inp" name="company_name" value={v.company_name} maxLength={120} onChange={(e) => setV({ ...v, company_name: e.target.value })} />
          </label>
          <label className="fl">
            Company email
            <input className="inp" name="company_email" value={v.company_email} onChange={(e) => setV({ ...v, company_email: e.target.value })} placeholder="sender@example.com" />
          </label>
          <label className="fl">
            Company phone
            <input className="inp" name="company_phone" value={v.company_phone} onChange={(e) => setV({ ...v, company_phone: e.target.value })} placeholder="+00 00000 00000" />
          </label>
          <label className="fl">
            Company website
            <input className="inp" name="company_website" value={v.company_website} onChange={(e) => setV({ ...v, company_website: e.target.value })} placeholder="https://example.com" />
          </label>
        </div>
        <label className="fl">
          Company address (used in email footers)
          <textarea className="ta" rows={3} name="company_address" value={v.company_address} maxLength={300} onChange={(e) => setV({ ...v, company_address: e.target.value })} />
        </label>
        <strong>Signatory</strong>
        <div className="hb-grid2">
          <label className="fl">
            Signatory name
            <input className="inp" name="signatory_name" value={v.signatory_name} maxLength={120} onChange={(e) => setV({ ...v, signatory_name: e.target.value })} />
          </label>
          <label className="fl">
            Signatory title
            <input className="inp" name="signatory_title" value={v.signatory_title} maxLength={120} onChange={(e) => setV({ ...v, signatory_title: e.target.value })} />
          </label>
        </div>
        <strong>Defaults for each offer</strong>
        <div className="hb-grid2">
          <label className="fl">
            Stipend or salary
            <select className="inp" value={v.default_comp_label} onChange={(e) => setV({ ...v, default_comp_label: e.target.value as 'Stipend' | 'Salary' })}>
              <option>Stipend</option>
              <option>Salary</option>
            </select>
          </label>
          <label className="fl">
            Working days and hours
            <input className="inp" value={v.default_working_days_hours} onChange={(e) => setV({ ...v, default_working_days_hours: e.target.value })} placeholder="Monday to Friday, 10:00 am to 6:00 pm" />
          </label>
          <label className="fl">
            Probation (months)
            <input className="inp" type="number" min={0} max={24} value={v.default_probation_months} onChange={(e) => setV({ ...v, default_probation_months: Number(e.target.value) || 0 })} />
          </label>
          <label className="fl">
            Notice period (days)
            <input className="inp" type="number" min={0} max={365} value={v.default_notice_days} onChange={(e) => setV({ ...v, default_notice_days: Number(e.target.value) || 0 })} />
          </label>
          <label className="fl">
            Days to accept after issue
            <input className="inp" type="number" min={1} max={60} value={v.default_acceptance_days} onChange={(e) => setV({ ...v, default_acceptance_days: Number(e.target.value) || 1 })} />
          </label>
        </div>
        <div>
          <Button type="submit" variant="primary" disabled={busy}>
            Save details
          </Button>
        </div>
      </form>

      <div className="card-body hb-grid2" style={{ borderTop: '1px solid var(--line, #e2e5ec)' }}>
        <ImageCard kind="logo" label="Logo" has={v.has_logo} updated={v.images_updated_at} onChanged={refresh} />
        <ImageCard kind="signature" label="Signature" has={v.has_signature} updated={v.images_updated_at} onChanged={refresh} />
      </div>

      <div className="card-body grid gap-3" style={{ borderTop: '1px solid var(--line, #e2e5ec)' }}>
        <strong>Letter wording</strong>
        <div className="flex flex-wrap gap-1" aria-label="Fields you can insert">
          {OFFER_TOKENS.map((t) => (
            <button key={t} type="button" className="btn btn-sm" onMouseDown={(e) => e.preventDefault()} onClick={() => insertAtCursor(last.current, `{{${t}}}`)}>
              {TOKEN_LABELS[t]}
            </button>
          ))}
        </div>
        <div className="hb-grid2">
          <div className="grid gap-3">
            {txt('greeting', 'Greeting')}
            {txt('heading', 'Welcome heading')}
            {txt('intro', 'Introduction', true)}
            {txt('terms_intro', 'Terms introduction')}
            <fieldset className="fl" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend>Terms</legend>
              <div className="grid gap-2">
                {w.terms.map((t, i) => (
                  <div key={i} className="grid gap-1" data-testid="offer-term">
                    <textarea className="ta" rows={2} aria-label={`Term ${i + 1}`} value={t.text} onChange={(e) => setW((p) => ({ ...p, terms: p.terms.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) }))} {...track} />
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="flex items-center gap-1">
                        <input type="checkbox" checked={t.enabled} onChange={(e) => setW((p) => ({ ...p, terms: p.terms.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x)) }))} /> On
                      </label>
                      <Button size="sm" disabled={i === 0} onClick={() => moveTerm(i, -1)} aria-label={`Move term ${i + 1} up`}>
                        Up
                      </Button>
                      <Button size="sm" disabled={i === w.terms.length - 1} onClick={() => moveTerm(i, 1)} aria-label={`Move term ${i + 1} down`}>
                        Down
                      </Button>
                      <Button size="sm" disabled={w.terms.length <= 1} onClick={() => setW((p) => ({ ...p, terms: p.terms.filter((_, j) => j !== i) }))} aria-label={`Remove term ${i + 1}`}>
                        Remove
                      </Button>
                    </div>
                  </div>
                ))}
                <div>
                  <Button size="sm" disabled={w.terms.length >= 20} onClick={() => setW((p) => ({ ...p, terms: [...p.terms, { text: '', enabled: true }] }))}>
                    Add term
                  </Button>
                </div>
              </div>
            </fieldset>
            {txt('provisional', 'Provisional paragraph', true)}
            {txt('acceptance_window', 'Acceptance window paragraph', true)}
            {w.sign_off.map((line, i) => (
              <label key={i} className="fl">
                Sign-off line {i + 1}
                <input className="inp" value={line} onChange={(e) => setW((p) => ({ ...p, sign_off: p.sign_off.map((x, j) => (j === i ? e.target.value : x)) }))} {...track} />
              </label>
            ))}
            {txt('acceptance_label', 'Acceptance divider label')}
            {txt('acceptance_statement', 'Acceptance statement', true)}
            {problems.length ? (
              <ul className="err m-0 pl-4 small" role="alert" data-testid="wording-problems">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                disabled={busy || problems.length > 0}
                onClick={async () => {
                  const r = await run(() => saveOfferWording(w), 'Wording saved');
                  if (r !== null) refresh();
                }}
              >
                Save wording
              </Button>
              <Button disabled={busy} onClick={() => setResetOpen(true)}>
                Reset wording to default
              </Button>
            </div>
          </div>
          <div className="grid gap-2" data-testid="offer-sample-preview">
            <span className="muted small">Sample letter with sample data</span>
            {previewNote ? <span className="muted small">{previewNote}</span> : null}
            {pdfUrl ? <iframe title="Sample offer letter" data-testid="sample-pdf-frame" style={{ width: '100%', height: 640, border: '1px solid #e5e5e5' }} src={pdfUrl} /> : <span className="muted small">Building the preview.</span>}
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={resetOpen}
        title="Reset the letter wording?"
        confirmLabel="Reset wording"
        busyLabel="Resetting"
        danger
        onClose={() => setResetOpen(false)}
        onConfirm={async () => {
          const r = await run(() => resetOfferWording(), 'Wording reset to default');
          if (!r) return false;
          setW(DEFAULT_WORDING);
          refresh();
        }}
      >
        Every text in the letter goes back to the built-in wording. Your edits are lost.
      </ConfirmDialog>
    </section>
  );
}
