import 'server-only';
import { getResendFrom, getSecret } from '@/lib/settings';

/** Slack incoming webhook and Resend email for scheduled jobs. Both optional: a missing key skips the send. */

export async function postSlack(text: string): Promise<'sent' | 'skipped' | 'failed'> {
  const { value: url } = await getSecret('slack');
  if (!url) return 'skipped';
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  return res?.ok ? 'sent' : 'failed';
}

export async function sendEmail(to: string[], subject: string, text: string): Promise<'sent' | 'skipped' | 'failed'> {
  if (!to.length) return 'skipped';
  const [{ value: key }, from] = await Promise.all([getSecret('resend'), getResendFrom()]);
  if (!key || !from) return 'skipped';
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to, subject, text }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  return res?.ok ? 'sent' : 'failed';
}
