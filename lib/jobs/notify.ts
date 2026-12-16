import 'server-only';
import { getResendFrom, getSecret } from '@/lib/settings';
import { createAdminClient } from '@/lib/supabase/admin';
import { SLACK_COLUMNS, slackAllowedFrom, slackSettingsFromRow, type SlackKind, type SlackSettings } from '@/lib/ops/slack';

/** Slack incoming webhook and Resend email for scheduled jobs. Both optional: a missing key skips the send. */

/** Current Slack switches. Anything unexpected (no row, no columns yet, a read error) counts as ON so jobs behave as before. */
export async function loadSlackSettings(): Promise<SlackSettings> {
  try {
    const { data, error } = await createAdminClient().from('app_settings').select(SLACK_COLUMNS).eq('id', 1).maybeSingle();
    if (error) {
      // 42703 = the migration has not been applied yet: that is normal, stay ON without noise.
      if (error.code !== '42703') console.warn('[slack] could not read the notification settings, treating them as on');
      return slackSettingsFromRow(null);
    }
    return slackSettingsFromRow(data as Record<string, unknown> | null);
  } catch {
    console.warn('[slack] could not read the notification settings, treating them as on');
    return slackSettingsFromRow(null);
  }
}

export async function slackAllowed(kind: SlackKind): Promise<boolean> {
  return slackAllowedFrom(await loadSlackSettings(), kind);
}

export async function postSlack(kind: SlackKind, text: string): Promise<'sent' | 'skipped' | 'failed' | 'disabled'> {
  const { value: url } = await getSecret('slack');
  if (!url) return 'skipped';
  if (!(await slackAllowed(kind))) {
    console.log(`[slack] skipped: Slack notifications are off (${kind})`);
    return 'disabled';
  }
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
