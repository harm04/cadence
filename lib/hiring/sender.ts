import 'server-only';
import { decryptSecret, encryptSecret } from '@/lib/settings';
import { getSecret } from '@/lib/settings';
import type { HDb } from '@/lib/hiring/db';
import { HiringError } from '@/lib/hiring/errors';
import { assertSenderVerified, type SenderState } from '@/lib/hiring/senderGate';

/** The one hiring sender row, the Resend key to use and the Resend Domains API. Server only; the key never leaves the server. */
export interface SenderRow extends SenderState {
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

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  replyTo?: string | null;
  attachments?: { filename: string; content: Buffer }[];
}

/** Sends from the hiring sender only. Throws SENDER_NOT_VERIFIED unless the sender is verified. */
export async function sendHiringEmail(adb: HDb, mail: OutgoingEmail, preloaded?: SenderRow): Promise<{ id: string; from: string }> {
  const sender = preloaded ?? (await loadSender(adb));
  assertSenderVerified(sender);
  const { key } = await resolveKey(sender);
  if (!key) throw new HiringError('No Resend key is set. Add one in Hiring settings or the Resend key in Manage > Team.');
  const from = sender.from_name ? `${sender.from_name} <${sender.from_email}>` : String(sender.from_email);
  const r = await resend(key, '/emails', {
    method: 'POST',
    body: {
      from,
      to: [mail.to],
      subject: mail.subject,
      text: mail.text,
      ...(mail.replyTo || sender.reply_to ? { reply_to: mail.replyTo || sender.reply_to } : {}),
      ...(mail.attachments?.length ? { attachments: mail.attachments.map((a) => ({ filename: a.filename, content: a.content.toString('base64') })) } : {}),
    },
  });
  if (!r.ok || typeof r.json.id !== 'string') throw new HiringError(`Resend did not accept the email (status ${r.status || 'no reply'}).`);
  return { id: r.json.id, from };
}
