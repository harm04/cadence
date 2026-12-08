import 'server-only';
import type { HDb } from '@/lib/hiring/db';
import { loadSender, sendHiringEmail } from '@/lib/hiring/sender';
import { senderReady } from '@/lib/hiring/senderGate';

/** Sends Queued rows whose time has come. Rows with a missing sender stay queued. */
export async function dispatchQueued(adb: HDb, opts: { ids?: string[]; now?: Date } = {}): Promise<{ sent: number; failed: number; blocked: number }> {
  const now = (opts.now ?? new Date()).toISOString();
  let q = adb.from('email_sends').select('*').eq('status', 'Queued').or(`send_after.is.null,send_after.lte.${now}`).order('created_at').limit(500);
  if (opts.ids) q = q.in('id', opts.ids);
  const { data: rows } = await q;
  const list = (rows ?? []) as {
    id: string;
    to_email: string;
    subject: string;
    body_rendered: string;
    attachments: { filename: string; content_b64?: string; bucket?: string; path?: string }[] | null;
  }[];
  if (!list.length) return { sent: 0, failed: 0, blocked: 0 };
  const sender = await loadSender(adb);
  if (!senderReady(sender)) return { sent: 0, failed: 0, blocked: list.length };
  let sent = 0;
  let failed = 0;
  for (let i = 0; i < list.length; i += 5) {
    await Promise.all(
      list.slice(i, i + 5).map(async (row) => {
        try {
          const attachments = [];
          for (const a of row.attachments ?? []) {
            if (a.content_b64) attachments.push({ filename: a.filename, content: Buffer.from(a.content_b64, 'base64') });
            else if (a.bucket && a.path) {
              const dl = await adb.storage.from(a.bucket).download(a.path);
              if (dl.data) attachments.push({ filename: a.filename, content: Buffer.from(await dl.data.arrayBuffer()) });
            }
          }
          const r = await sendHiringEmail(adb, { to: row.to_email, subject: row.subject, text: row.body_rendered, attachments }, sender);
          await adb.from('email_sends').update({ status: 'Sent', provider_id: r.id, from_email: r.from, error: null }).eq('id', row.id);
          sent += 1;
        } catch (err) {
          failed += 1;
          await adb.from('email_sends').update({ status: 'Failed', error: err instanceof Error ? err.message.slice(0, 300) : 'Failed' }).eq('id', row.id);
        }
      }),
    );
    if (i + 5 < list.length) await new Promise((r) => setTimeout(r, 250));
  }
  return { sent, failed, blocked: 0 };
}
