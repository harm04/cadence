'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui';
import { getSenderStatus, saveSender, sendTestEmail, verifySender, type SenderStatus } from '@/lib/actions/hiring/email';
import { DnsRecords } from './DnsRecords';
import { Pill, fmtWhen, useRun } from './shared';

const TONE = { not_set: 'neutral', pending: 'warn', verified: 'ok', failed: 'bad' } as const;
const WORDS = { not_set: 'Not set', pending: 'Pending DNS', verified: 'Verified', failed: 'Failed' } as const;

export function SenderSettings({ initial }: { initial: SenderStatus }) {
  const router = useRouter();
  const { run, busy } = useRun();
  const [s, setS] = useState(initial);
  const d = s.detail!;
  const [email, setEmail] = useState(d.from_email ?? '');
  const [name, setName] = useState(d.from_name ?? '');
  const [reply, setReply] = useState(d.reply_to ?? '');
  const [key, setKey] = useState('');
  return (
    <section className="card" aria-labelledby="ss-h" data-testid="sender-settings">
      <div className="card-head">
        <h2 id="ss-h">Hiring sender</h2>
        <Pill tone={TONE[d.domain_status]}>{WORDS[d.domain_status]}</Pill>
      </div>
      <div className="card-body grid gap-3">
        <p className="muted small m-0">All hiring emails go out from this address only. There is no default. Emails stay off until the domain is verified.</p>
        <form
          className="grid gap-3"
          noValidate
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(() => saveSender({ fromEmail: email, fromName: name, replyTo: reply, apiKey: key }), 'Sender saved');
            if (r) {
              setS(r);
              setKey('');
              router.refresh();
            }
          }}
        >
          <div className="hb-grid2">
            <label className="fl">
              From address
              <input className="inp" name="from_email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@your-domain.com" />
            </label>
            <label className="fl">
              From name
              <input className="inp" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="fl">
              Reply-to (optional)
              <input className="inp" value={reply} onChange={(e) => setReply(e.target.value)} />
            </label>
            <label className="fl">
              Dedicated Resend key (optional)
              <input className="inp" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={d.key_source === 'dedicated' ? `Saved, ends ${d.key_last4?.slice(-4)}` : 'Leave empty to use the existing key'} />
              <span className="muted small">
                Using: {d.key_source === 'none' ? 'no key yet' : d.key_source === 'shared' ? 'the Resend key from Manage' : d.key_source === 'env' ? 'the server setting' : 'the dedicated key'}
                {d.key_last4 ? ` (${d.key_last4})` : ''}. The key is never shown again.
              </span>
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={busy || !email.trim()}>
              Save sender
            </Button>
            <Button
              disabled={busy || d.domain_status === 'not_set'}
              onClick={async () => {
                const r = await run(() => verifySender(), 'Checked with Resend');
                if (r) setS(r);
              }}
            >
              Check DNS now
            </Button>
            <Button
              disabled={busy || d.domain_status !== 'verified'}
              onClick={async () => {
                const r = await run(() => sendTestEmail());
                if (r) {
                  const st = await run(() => getSenderStatus(), `Test sent to ${r.to}`);
                  if (st) setS(st);
                }
              }}
            >
              Send test to me
            </Button>
          </div>
        </form>
        {d.last_test_at ? (
          <p className="muted small m-0">
            Last test {fmtWhen(d.last_test_at)}: {d.last_test_ok ? 'delivered to Resend' : 'failed'}.
          </p>
        ) : null}
        {d.domain_status === 'pending' ? <p className="muted small m-0">Add these records at your domain provider. Cadence checks every 30 minutes for 72 hours, or press Check DNS now.</p> : null}
        <DnsRecords records={d.dns_records} />
        <p className="muted small m-0">Delivery tracking: in Resend, add a webhook to this site at /api/hiring/email-webhook and put its signing secret in the RESEND_WEBHOOK_SECRET setting.</p>
      </div>
    </section>
  );
}
