import 'server-only';
import nodemailer from 'nodemailer';
import type Mail from 'nodemailer/lib/mailer';
import { decryptSecret, encryptSecret } from '@/lib/settings';
import { getSecret } from '@/lib/settings';
import type { HDb } from '@/lib/hiring/db';
import { HiringError } from '@/lib/hiring/errors';
import { assertSenderVerified, type SenderState } from '@/lib/hiring/senderGate';

/** The one hiring sender row, the Resend key to use and the Resend Domains API. Server only; the key never leaves the server. */
export interface SenderRow extends SenderState {
  provider?: 'resend' | 'smtp';
  smtp_host?: string | null;
  smtp_port?: number | null;
  smtp_pass_enc?: string | null;
  smtp_pass_last4?: string | null;
  from_name: string | null;
  reply_to: string | null;
  resend_domain_id: string | null;
  dns_records: DnsRecord[] | null;
  api_key_enc: string | null;
  verified_at: string | null;
  last_test_at: string | null;
  last_test_ok: boolean | null;
  pending_since: string | null;
}
export interface DnsRecord {
  record?: string;
  name: string;
  type: string;
  value: string;
  priority?: number;
  status?: string;
}

/** RESEND_API_URL is for the local test stack only (a fake Resend). Leave it empty in every real environment. */
const API = process.env.RESEND_API_URL || 'https://api.resend.com';

export async function loadSender(adb: HDb): Promise<SenderRow> {
  const { data, error } = await adb.from('hiring_sender').select('*').eq('id', 1).maybeSingle();
  if (error) throw new Error(error.message);
  return (data ?? { from_email: null, domain_status: 'not_set' }) as SenderRow;
}

/** Dedicated key (encrypted), else RESEND_HIRING_API_KEY, else the existing Resend key. */
export async function resolveKey(s: Pick<SenderRow, 'api_key_enc'>): Promise<{ key: string | null; source: 'dedicated' | 'env' | 'shared' | 'none' }> {
  const dedicated = decryptSecret(s.api_key_enc);
  if (dedicated) return { key: dedicated, source: 'dedicated' };
  if (process.env.RESEND_HIRING_API_KEY) return { key: process.env.RESEND_HIRING_API_KEY, source: 'env' };
  const shared = await getSecret('resend');
  return shared.value ? { key: shared.value, source: 'shared' } : { key: null, source: 'none' };
}

export const encryptKey = encryptSecret;
export const last4 = (k: string | null) => (k ? k.slice(-4) : null);

async function resend(key: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<{ ok: boolean; status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${API}${path}`, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!res) return { ok: false, status: 0, json: {} };
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, json };
}

export function mapDomainStatus(s: unknown): SenderState['domain_status'] {
  if (s === 'verified') return 'verified';
  if (s === 'failed') return 'failed';
  return 'pending';
}

/** Adds the From domain to Resend, or finds it when the account already has it. */
export async function ensureDomain(key: string, domain: string): Promise<{ id: string; status: SenderState['domain_status']; records: DnsRecord[] }> {
  const list = await resend(key, '/domains');
  if (list.status === 401 || list.status === 403) throw new HiringError('Resend refused the key. It needs Full access to manage domains.');
  const existing = ((list.json.data as { id: string; name: string }[] | undefined) ?? []).find((d) => d.name.toLowerCase() === domain);
  if (existing) return getDomain(key, existing.id);
  const created = await resend(key, '/domains', { method: 'POST', body: { name: domain } });
  if (!created.ok || typeof created.json.id !== 'string') throw new HiringError('Resend could not add that domain. Check the address and the key, then try again.');
  return { id: created.json.id, status: mapDomainStatus(created.json.status), records: (created.json.records as DnsRecord[] | undefined) ?? [] };
}

export async function getDomain(key: string, id: string) {
  const r = await resend(key, `/domains/${id}`);
  if (!r.ok) throw new HiringError('Could not read the domain from Resend. Try again.');
  return { id, status: mapDomainStatus(r.json.status), records: (r.json.records as DnsRecord[] | undefined) ?? [] };
}

export async function verifyDomain(key: string, id: string) {
  await resend(key, `/domains/${id}/verify`, { method: 'POST' });
  return getDomain(key, id);
}

/** At most this many emails go out through Google SMTP in any 24 hours; the rest wait in the queue. */
export const SMTP_DAILY_LIMIT = 400;
/** How many more emails may go out through SMTP, given how many were sent in the last 24 hours. */
export const smtpAllowance = (sentLast24h: number): number => Math.max(0, SMTP_DAILY_LIMIT - sentLast24h);

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html?: string | null;
  replyTo?: string | null;
  attachments?: { filename: string; content: Buffer; contentType?: string }[];
}

/** PDF and calendar files get an explicit content type; a calendar file carries its METHOD so mail apps show Accept/Decline. */
export function contentTypeFor(filename: string, content: Buffer): string {
  const f = filename.toLowerCase();
  if (f.endsWith('.pdf')) return 'application/pdf';
  if (f.endsWith('.ics')) {
    const m = /^METHOD:([A-Z]+)/m.exec(content.toString('utf8'));
    return `text/calendar; charset=utf-8; method=${m?.[1] ?? 'REQUEST'}`;
  }
  return 'application/octet-stream';
}

/** The message as nodemailer takes it. Pure, so tests can compile it without a network. */
export function smtpMessage(from: string, replyTo: string | null | undefined, mail: OutgoingEmail): Mail.Options {
  return {
    from,
    to: mail.to,
    ...(replyTo ? { replyTo } : {}),
    subject: mail.subject,
    text: mail.text,
    ...(mail.html ? { html: mail.html } : {}),
    attachments: (mail.attachments ?? []).map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType ?? contentTypeFor(a.filename, a.content) })),
  };
}

/** RESEND_API_URL-style test hooks: when set, SMTP connects to a local fake without TLS. Empty in every real environment. */
function smtpTarget(s: Pick<SenderRow, 'smtp_host' | 'smtp_port'>) {
  const host = process.env.HIRING_SMTP_HOST_OVERRIDE || s.smtp_host || 'smtp.gmail.com';
  const port = Number(process.env.HIRING_SMTP_PORT_OVERRIDE || s.smtp_port || 465);
  const local = !!process.env.HIRING_SMTP_HOST_OVERRIDE;
  return { host, port, ...(local ? { secure: false, ignoreTLS: true } : { secure: true }) };
}

export function smtpTransport(s: Pick<SenderRow, 'smtp_host' | 'smtp_port' | 'from_email'>, pass: string) {
  return nodemailer.createTransport({
    ...smtpTarget(s),
    auth: { user: String(s.from_email), pass },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 15_000,
  });
}

/** Plain messages only: never the password, never the server's own text. */
export function smtpErrorMessage(err: unknown, stage: 'login' | 'send' = 'send'): string {
  const e = err as { code?: string; responseCode?: number } | null;
  if (e?.code === 'EAUTH' || e?.responseCode === 535 || e?.responseCode === 534) return 'Google refused the login. Check the address and the app password.';
  if (e?.code && ['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ECONNREFUSED', 'ENOTFOUND', 'ECONNRESET'].includes(e.code)) return 'Could not connect to the mail server. Try again in a minute.';
  if (stage === 'login') return 'The mail server did not accept the login. Try again.';
  return 'The mail server rejected the message.';
}

export function smtpPassword(s: Pick<SenderRow, 'smtp_pass_enc'>): string | null {
  return decryptSecret(s.smtp_pass_enc ?? null);
}

/** Logs in only (no message). Returns null when fine, else a plain message. */
export async function smtpLoginCheck(s: SenderRow): Promise<{ ok: true } | { ok: false; kind: 'login' | 'connect'; message: string }> {
  const pass = smtpPassword(s);
  if (!pass) return { ok: false, kind: 'login', message: 'Save the app password first.' };
  try {
    await smtpTransport(s, pass).verify();
    return { ok: true };
  } catch (err) {
    const code = (err as { code?: string }).code;
    return { ok: false, kind: code === 'EAUTH' || (err as { responseCode?: number }).responseCode === 535 ? 'login' : 'connect', message: smtpErrorMessage(err, 'login') };
  }
}

/** Sends from the hiring sender only. Throws SENDER_NOT_VERIFIED unless the sender is verified. */
export async function sendHiringEmail(adb: HDb, mail: OutgoingEmail, preloaded?: SenderRow, opts: { skipGate?: boolean } = {}): Promise<{ id: string; from: string }> {
  const sender = preloaded ?? (await loadSender(adb));
  // skipGate is only for the Verify and send test action, which is how a sender becomes verified.
  if (!opts.skipGate) assertSenderVerified(sender);
  const from = sender.from_name ? `${sender.from_name} <${sender.from_email}>` : String(sender.from_email);
  if ((sender.provider ?? 'resend') === 'smtp') {
    const pass = smtpPassword(sender);
    if (!pass) throw new HiringError('The app password is not saved. Open Hiring settings.');
    try {
      const info = await smtpTransport(sender, pass).sendMail(smtpMessage(from, mail.replyTo || sender.reply_to, mail));
      return { id: String(info.messageId ?? ''), from };
    } catch (err) {
      throw new HiringError(smtpErrorMessage(err));
    }
  }
  const { key } = await resolveKey(sender);
  if (!key) throw new HiringError('No Resend key is set. Add one in Hiring settings or the Resend key in Manage > Team.');
  const r = await resend(key, '/emails', {
    method: 'POST',
    body: {
      from,
      to: [mail.to],
      subject: mail.subject,
      text: mail.text,
      ...(mail.html ? { html: mail.html } : {}),
      ...(mail.replyTo || sender.reply_to ? { reply_to: mail.replyTo || sender.reply_to } : {}),
      ...(mail.attachments?.length ? { attachments: mail.attachments.map((a) => ({ filename: a.filename, content: a.content.toString('base64'), content_type: a.contentType ?? contentTypeFor(a.filename, a.content) })) } : {}),
    },
  });
  if (!r.ok || typeof r.json.id !== 'string') throw new HiringError(`Resend did not accept the email (status ${r.status || 'no reply'}).`);
  return { id: r.json.id, from };
}
