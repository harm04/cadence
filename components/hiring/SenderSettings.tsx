'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui';
import { getSenderStatus, saveSender, sendTestEmail, verifySender, verifySmtpSender, type SenderStatus } from '@/lib/actions/hiring/email';
import { DnsRecords } from './DnsRecords';
import { Pill, fmtWhen, useRun } from './shared';

const TONE = { not_set: 'neutral', pending: 'warn', verified: 'ok', failed: 'bad' } as const;
const RESEND_WORDS = { not_set: 'Not set', pending: 'Pending DNS', verified: 'Verified', failed: 'Failed' } as const;
const SMTP_WORDS = { not_set: 'Not set', pending: 'Not verified', verified: 'Verified', failed: 'Failed' } as const;

export function SenderSettings({ initial }: { initial: SenderStatus }) {
  const router = useRouter();
  const { run, busy } = useRun();
  const [s, setS] = useState(initial);
  const d = s.detail!;
  const [kind, setKind] = useState<'smtp' | 'resend'>(d.provider);
  const [email, setEmail] = useState(d.from_email ?? '');
  const [name, setName] = useState(d.from_name ?? '');
  const [reply, setReply] = useState(d.reply_to ?? '');
  const [key, setKey] = useState('');
  const [pass, setPass] = useState('');
  const saved = d.provider; // what is stored
  const words = saved === 'smtp' ? SMTP_WORDS : RESEND_WORDS;
  // A type that is not the saved one has not been verified yet.
  const status = kind === saved ? d.domain_status : 'not_set';

  async function save(extra: { removePassword?: boolean } = {}) {
    const r = await run(
      () => saveSender({ provider: kind, fromEmail: email, fromName: name, replyTo: reply, ...(kind === 'smtp' ? { appPassword: pass, removePassword: !!extra.removePassword } : { apiKey: key }) }),
      extra.removePassword ? 'Saved password removed' : 'Sender saved',
    );
    if (r) {
      setS(r);
      setKey('');
      setPass('');
      router.refresh();
    }
    return r;
  }

  return (
    <section className="card" aria-labelledby="ss-h" data-testid="sender-settings">
      <div className="card-head">
        <h2 id="ss-h">Hiring sender</h2>
        <Pill tone={TONE[status]}>{(kind === 'smtp' ? SMTP_WORDS : words)[status]}</Pill>
      </div>
      <div className="card-body grid gap-3">
        <p className="muted small m-0">All hiring emails go out from this address only. There is no default. Emails stay off until the sender is verified.</p>
        <fieldset className="fl" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="fl">Sender type</legend>
          <div className="flex flex-wrap gap-3">
            <label className="flex gap-2 items-center">
              <input type="radio" name="sender_kind" value="smtp" checked={kind === 'smtp'} onChange={() => setKind('smtp')} />
              Google Workspace or Gmail (SMTP)
            </label>
            <label className="flex gap-2 items-center">
              <input type="radio" name="sender_kind" value="resend" checked={kind === 'resend'} onChange={() => setKind('resend')} />
              Resend
            </label>
          </div>
        </fieldset>
        <form
          className="grid gap-3"
          noValidate
          onSubmit={async (e) => {
            e.preventDefault();
            await save();
          }}
        >
          {kind === 'smtp' ? (
            <ol className="muted small m-0" style={{ paddingLeft: 18 }} data-testid="smtp-help">
              <li>Turn on 2-Step Verification for the mailbox in its Google Account.</li>
              <li>Open Google Account, Security, App passwords, and create one named &quot;Cadence hiring&quot;.</li>
              <li>Paste the 16 character password below, without spaces. Use the app password, not the account password.</li>
              <li>The From address must be that mailbox. Then press Verify and send test.</li>
            </ol>
          ) : null}
          <div className="hb-grid2">
            <label className="fl">
              From address
              <input className="inp" name="from_email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={kind === 'smtp' ? 'hiring@your-company.com' : 'name@your-domain.com'} />
            </label>
            <label className="fl">
              From name
              <input className="inp" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="fl">
              Reply-to (optional)
              <input className="inp" value={reply} onChange={(e) => setReply(e.target.value)} />
            </label>
            {kind === 'smtp' ? (
              <label className="fl">
                App password
                <input
                  className="inp"
                  name="smtp_password"
                  type="password"
                  autoComplete="new-password"
                  value={pass}
                  onChange={(e) => setPass(e.target.value)}
                  placeholder={d.smtp_pass_last4 ? `Saved, ends ${d.smtp_pass_last4}` : 'Paste the app password'}
                />
                <span className="muted small">{d.smtp_pass_last4 ? `Saved, ends ${d.smtp_pass_last4}. Leave empty to keep it.` : 'Not saved yet.'} It is never shown again.</span>
              </label>
            ) : (
              <label className="fl">
                Dedicated Resend key (optional)
                <input className="inp" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={d.key_source === 'dedicated' ? `Saved, ends ${d.key_last4?.slice(-4)}` : 'Leave empty to use the existing key'} />
                <span className="muted small">
                  Using: {d.key_source === 'none' ? 'no key yet' : d.key_source === 'shared' ? 'the Resend key from Manage' : d.key_source === 'env' ? 'the server setting' : 'the dedicated key'}
                  {d.key_last4 ? ` (${d.key_last4})` : ''}. The key is never shown again.
                </span>
              </label>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={busy || !email.trim()}>
              Save sender
            </Button>
            {kind === 'smtp' ? (
              <>
                <Button
                  disabled={busy || saved !== 'smtp' || d.domain_status === 'not_set' || !d.smtp_pass_last4}
                  onClick={async () => {
                    const r = await run(() => verifySmtpSender(), 'Verified. A test email was sent to you.');
                    if (r) {
                      setS(r);
                      router.refresh();
                    } else {
                      const st = await getSenderStatus();
                      if (st.ok) setS(st.data);
                    }
                  }}
                >
                  Verify and send test
                </Button>
                {d.smtp_pass_last4 && saved === 'smtp' ? (
                  <Button disabled={busy} onClick={() => void save({ removePassword: true })}>
                    Remove saved password
                  </Button>
                ) : null}
              </>
            ) : (
              <>
                <Button
                  disabled={busy || saved !== 'resend' || d.domain_status === 'not_set'}
                  onClick={async () => {
                    const r = await run(() => verifySender(), 'Checked with Resend');
                    if (r) setS(r);
                  }}
                >
                  Check DNS now
                </Button>
                <Button
                  disabled={busy || saved !== 'resend' || d.domain_status !== 'verified'}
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
              </>
            )}
          </div>
        </form>
        {d.last_test_at && kind === saved ? (
          <p className="muted small m-0">
            Last test {fmtWhen(d.last_test_at)}: {d.last_test_ok ? (saved === 'smtp' ? 'sent' : 'delivered to Resend') : 'failed'}.
          </p>
        ) : null}
        {kind === 'smtp' ? (
          <p className="muted small m-0">Delivery and bounce tracking is not available with Google SMTP. Bounces arrive in the mailbox.</p>
        ) : (
          <>
            {d.domain_status === 'pending' && saved === 'resend' ? <p className="muted small m-0">Add these records at your domain provider. Cadence checks every 30 minutes for 72 hours, or press Check DNS now.</p> : null}
            <DnsRecords records={saved === 'resend' ? d.dns_records : []} />
            <p className="muted small m-0">Delivery tracking: in Resend, add a webhook to this site at /api/hiring/email-webhook and put its signing secret in the RESEND_WEBHOOK_SECRET setting.</p>
          </>
        )}
      </div>
    </section>
  );
}
