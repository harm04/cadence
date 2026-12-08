'use client';

import { useState } from 'react';
import { respondToOffer } from '@/lib/actions/hiring/offers';

/** The candidate's side: accept or decline once. No sign-in; the link is the key. */
export function OfferResponse({ token, company, candidate, position, expiry, details }: { token: string; company: string; candidate: string; position: string; expiry: string; details: { label: string; value: string }[] }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<null | 'accept' | 'decline'>(null);
  const [error, setError] = useState('');
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');

  async function answer(decision: 'accept' | 'decline') {
    setBusy(true);
    setError('');
    const r = await respondToOffer(token, decision, reason);
    setBusy(false);
    if (r.ok) setDone(r.data.decision);
    else setError(r.error);
  }

  if (done)
    return (
      <div role="status" data-testid="offer-done">
        <h1 className="th1">{done === 'accept' ? 'Thank you. You accepted the offer.' : 'Your answer is recorded.'}</h1>
        <p>{done === 'accept' ? `${company} will contact you about the next steps.` : `We are sorry it did not work out. We wish you well.`}</p>
      </div>
    );

  return (
    <div className="grid gap-4">
      <div>
        <h1 className="th1">Your offer from {company}</h1>
        <p className="muted">
          {candidate}, {position}. Please answer by {expiry}.
        </p>
      </div>
      <dl className="grid gap-1 m-0" data-testid="offer-details">
        {details.map((d) => (
          <div key={d.label} className="flex gap-2">
            <dt className="muted" style={{ minWidth: 180 }}>
              {d.label}
            </dt>
            <dd className="m-0">{d.value}</dd>
          </div>
        ))}
      </dl>
      <p className="m-0">
        <a className="btn" href={`/offer/${token}/pdf`} target="_blank" rel="noreferrer" data-testid="offer-pdf-link">
          Download letter (PDF)
        </a>
      </p>
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
      {declining ? (
        <div className="grid gap-2">
          <label className="fl">
            Reason (optional)
            <textarea className="ta" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void answer('decline')}>
              Confirm decline
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => setDeclining(false)}>
              Back
            </button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void answer('accept')}>
            Accept offer
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => setDeclining(true)}>
            Decline
          </button>
        </div>
      )}
      <p className="muted small m-0">This link works once. Questions? Reply to the email that brought you here.</p>
    </div>
  );
}
