import 'server-only';
import type { HDb } from '@/lib/hiring/db';
import { loadSender, smtpAllowance, sendHiringEmail, type OutgoingEmail } from '@/lib/hiring/sender';
import { renderEmail } from '@/lib/hiring/emailHtml';
import { loadBrand } from '@/lib/hiring/brand';
import { senderReady } from '@/lib/hiring/senderGate';

interface QueuedRow {
  id: string;
  to_email: string;
  subject: string;
  body_rendered: string;
  body_html: string | null;
  attachments: { filename: string; content_b64?: string; bucket?: string; path?: string; content_type?: string }[] | null;
}

/** Sends Queued rows whose time has come. Rows with a missing sender stay queued; with Google SMTP, so do rows past the daily limit. */
export async function dispatchQueued(adb: HDb, opts: { ids?: string[]; now?: Date } = {}): Promise<{ sent: number; failed: number; blocked: number; waitingForLimit: number }> {
  const now = opts.now ?? new Date();
  let q = adb.from('email_sends').select('*').eq('status', 'Queued').or(`send_after.is.null,send_after.lte.${now.toISOString()}`).order('created_at').limit(500);
  if (opts.ids) q = q.in('id', opts.ids);
  const { data: rows } = await q;
  const list = (rows ?? []) as QueuedRow[];
  const none = { sent: 0, failed: 0, blocked: 0, waitingForLimit: 0 };
  if (!list.length) return none;
  const sender = await loadSender(adb);
  if (!senderReady(sender)) return { ...none, blocked: list.length };
  const smtp = (sender.provider ?? 'resend') === 'smtp';
  let allowance = Infinity;
  if (smtp) {
    const since = new Date(now.getTime() - 24 * 3_600_000).toISOString();
    const { count } = await adb.from('email_sends').select('id', { count: 'exact', head: true }).eq('status', 'Sent').gte('sent_at', since);
    allowance = smtpAllowance(count ?? 0);
  }
  const todo = smtp ? list.slice(0, allowance) : list;
  const waitingForLimit = list.length - todo.length;
  let sent = 0;
  let failed = 0;
  let brand: Awaited<ReturnType<typeof loadBrand>> | null = null;

  const one = async (row: QueuedRow) => {
    try {
      const attachments: NonNullable<OutgoingEmail['attachments']> = [];
      for (const a of row.attachments ?? []) {
        if (a.content_b64) attachments.push({ filename: a.filename, content: Buffer.from(a.content_b64, 'base64'), ...(a.content_type ? { contentType: a.content_type } : {}) });
        else if (a.bucket && a.path) {
          const dl = await adb.storage.from(a.bucket).download(a.path);
          if (dl.data) attachments.push({ filename: a.filename, content: Buffer.from(await dl.data.arrayBuffer()), ...(a.content_type ? { contentType: a.content_type } : {}) });
        }
      }
      // Rows queued before round 11 have no HTML: wrap their plain text with the same renderer.
      let html = row.body_html;
      if (!html) {
        brand ??= await loadBrand(adb);
        html = renderEmail({ subject: row.subject, body: row.body_rendered, brand }).html;
      }
      const r = await sendHiringEmail(adb, { to: row.to_email, subject: row.subject, text: row.body_rendered, html, attachments }, sender);
      await adb.from('email_sends').update({ status: 'Sent', provider_id: r.id, from_email: r.from, error: null, sent_at: new Date().toISOString() }).eq('id', row.id);
      sent += 1;
    } catch (err) {
      failed += 1;
      await adb.from('email_sends').update({ status: 'Failed', error: err instanceof Error ? err.message.slice(0, 300) : 'Failed' }).eq('id', row.id);
    }
  };

  if (smtp) {
    // One connection at a time with a short pause, so Google is not hit in a burst.
    for (let i = 0; i < todo.length; i++) {
      await one(todo[i]!);
      if (i + 1 < todo.length) await new Promise((r) => setTimeout(r, 300));
    }
  } else {
    for (let i = 0; i < todo.length; i += 5) {
      await Promise.all(todo.slice(i, i + 5).map(one));
      if (i + 5 < todo.length) await new Promise((r) => setTimeout(r, 250));
    }
  }
  return { sent, failed, blocked: 0, waitingForLimit };
}
