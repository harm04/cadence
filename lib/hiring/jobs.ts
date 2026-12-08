import 'server-only';
import { hdb } from '@/lib/hiring/db';
import { dispatchQueued } from '@/lib/hiring/queue';
import { getDomain, loadSender, resolveKey } from '@/lib/hiring/sender';
import { createAdminClient } from '@/lib/supabase/admin';

/** Every 30 minutes: recheck a pending sender domain (for 72 h), send due queued emails, expire offers, anonymise past retention. */
export async function hiringTick(now: Date): Promise<Record<string, unknown>> {
  const adb = hdb(createAdminClient());
  const out: Record<string, unknown> = {};

  const sender = await loadSender(adb);
  if ((sender.provider ?? 'resend') === 'resend' && sender.domain_status === 'pending' && sender.resend_domain_id) {
    const since = sender.pending_since ? new Date(sender.pending_since).getTime() : 0;
    if (!since || now.getTime() - since <= 72 * 3_600_000) {
      const { key } = await resolveKey(sender);
      if (key) {
        try {
          const d = await getDomain(key, sender.resend_domain_id);
          await adb
            .from('hiring_sender')
            .update({ domain_status: d.status, dns_records: d.records, ...(d.status === 'verified' ? { verified_at: now.toISOString() } : {}) })
            .eq('id', 1);
          out.domain = d.status;
        } catch {
          out.domain = 'check failed';
        }
      }
    }
  }

  const mail = await dispatchQueued(adb, { now });
  out.emailsSent = mail.sent;
  out.emailsFailed = mail.failed;
  if (mail.blocked) out.emailsWaitingForSender = mail.blocked;
  if (mail.waitingForLimit) out.emailsWaitingForDailyLimit = mail.waitingForLimit;

  const { data: expired } = await adb.from('offer_letters').update({ status: 'Expired' }).eq('status', 'Sent').lt('token_expires_at', now.toISOString()).select('id');
  out.offersExpired = expired?.length ?? 0;

  const { data: paths } = await adb.rpc('hiring_anonymise_due');
  const files = ((paths as string[] | null) ?? []).filter(Boolean);
  if (files.length) await adb.storage.from('hiring-resumes').remove(files);
  out.anonymised = files.length;
  return out;
}
