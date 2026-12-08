'use server';

import { z } from 'zod';
import { ctx, requireAdmin, settings, uuid } from './common';
import { confirmWithToken, fromLine, prepareCore, type Prepared } from './emailCore';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from '@/lib/actions/result';
import { HiringError } from '@/lib/hiring/errors';
import { renderTemplate, unknownFields } from '@/lib/hiring/mergeFields';
import { mergeValues } from '@/lib/hiring/recipients';
import { encryptKey, ensureDomain, getDomain, loadSender, resolveKey, sendHiringEmail, verifyDomain, type DnsRecord } from '@/lib/hiring/sender';
import { assertSenderVerified, domainOf, senderReady, statusAfterChange } from '@/lib/hiring/senderGate';

const prepareInput = z.object({
  applicationIds: z.array(uuid).min(1).max(500),
  templateId: uuid.nullable().optional(),
  subject: z.string().max(300).optional(),
  body: z.string().max(20_000).optional(),
  sendAfterHours: z.number().int().min(0).max(168).optional(),
});

/** Shows exactly who gets what. Nothing is sent until confirmBulkSend with the token. */
export async function prepareBulkSend(input: z.input<typeof prepareInput>): Promise<ActionResult<Prepared>> {
  try {
    const p = prepareInput.safeParse(input);
    if (!p.success) return fromZodError(p.error);
    return ok(await prepareCore(await ctx(), p.data));
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function confirmBulkSend(confirmToken: string): Promise<ActionResult<{ batchId: string; queued: number; sentNow: number; sendAfter: string | null }>> {
  try {
    if (typeof confirmToken !== 'string' || confirmToken.length > 20_000) return fail('Bad request.');
    const r = await confirmWithToken(await ctx(), confirmToken);
    return ok({ batchId: r.batchId, queued: r.queued, sentNow: r.sentNow, sendAfter: r.sendAfter });
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Live preview of a template with sample values. Unknown merge fields are reported. */
export async function renderEmail(input: { subject: string; body: string; candidateName?: string; openingTitle?: string }): Promise<ActionResult<{ subject: string; body: string; unknown: string[]; missing: string[] }>> {
  try {
    const c = await ctx();
    const st = await settings(c.adb);
    const sender = await loadSender(c.adb);
    const v = mergeValues(
      { applicationId: '', candidateName: input.candidateName ?? 'Candidate Name', email: null, tags: [], status: 'Active', openingTitle: input.openingTitle ?? 'Opening title', interviewAt: 'Date and time', interviewLink: 'Link or place', offerLink: 'Offer link' },
      { companyName: st.company_name, senderName: sender.from_name || st.company_name },
    );
    const s = renderTemplate(input.subject.slice(0, 300), v);
    const b = renderTemplate(input.body.slice(0, 20_000), v);
    return ok({ subject: s.text, body: b.text, unknown: [...new Set([...unknownFields(input.subject), ...unknownFields(input.body)])], missing: [...new Set([...s.missing, ...b.missing])] });
  } catch (err) {
    return fromUnknownError(err);
  }
}

export interface SenderStatus {
  ready: boolean;
  /** Only filled for Admins. */
  detail: null | {
    from_email: string | null;
    from_name: string | null;
    reply_to: string | null;
    domain_status: 'not_set' | 'pending' | 'verified' | 'failed';
    dns_records: DnsRecord[];
    key_source: 'dedicated' | 'env' | 'shared' | 'none';
    key_last4: string | null;
    last_test_at: string | null;
    last_test_ok: boolean | null;
  };
}

export async function getSenderStatus(): Promise<ActionResult<SenderStatus>> {
  try {
    const c = await ctx();
    const s = await loadSender(c.adb);
    if (c.user.role !== 'admin') return ok({ ready: senderReady(s), detail: null });
    const k = await resolveKey(s);
    return ok({
      ready: senderReady(s),
      detail: {
        from_email: s.from_email,
        from_name: s.from_name,
        reply_to: s.reply_to,
        domain_status: s.domain_status,
        dns_records: s.dns_records ?? [],
        key_source: k.source,
        key_last4: k.source === 'none' ? null : `****${k.key!.slice(-4)}`,
        last_test_at: s.last_test_at,
        last_test_ok: s.last_test_ok,
      },
    });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const senderInput = z.object({
  fromEmail: z.string().trim().toLowerCase().email('Enter a valid sender address.').max(200),
  fromName: z.string().trim().max(100).optional().default(''),
  replyTo: z.string().trim().toLowerCase().email('Enter a valid reply-to address.').max(200).or(z.literal('')).optional().default(''),
  /** Optional dedicated Resend key. Left empty keeps the current choice. */
  apiKey: z.string().trim().max(300).optional().default(''),
  clearDedicatedKey: z.boolean().optional().default(false),
});

/** Saves the hiring sender and adds its domain to Resend. A different domain goes back to pending. */
export async function saveSender(input: z.input<typeof senderInput>): Promise<ActionResult<SenderStatus>> {
  try {
    const p = senderInput.safeParse(input);
    if (!p.success) return fromZodError(p.error);
    const c = await ctx();
    requireAdmin(c.user, 'change the hiring sender');
    const d = p.data;
    const prev = await loadSender(c.adb);
    const patch: Record<string, unknown> = { id: 1, from_email: d.fromEmail, from_name: d.fromName || null, reply_to: d.replyTo || null, updated_by: c.user.id, updated_at: new Date().toISOString() };
    if (d.apiKey) {
      if (d.apiKey.length < 10) return fail('That key looks too short.', { apiKey: 'Paste the full Resend key.' });
      patch.api_key_enc = encryptKey(d.apiKey);
    } else if (d.clearDedicatedKey) patch.api_key_enc = null;
    const keyChanged = 'api_key_enc' in patch;
    let status = statusAfterChange(prev, d.fromEmail);
    if (keyChanged) status = status === 'verified' ? 'pending' : status;
    if (status !== 'verified' || !prev.resend_domain_id || domainOf(prev.from_email) !== domainOf(d.fromEmail)) {
      const k = await resolveKey({ api_key_enc: (patch.api_key_enc as string | null | undefined) === undefined ? prev.api_key_enc : (patch.api_key_enc as string | null) });
      if (!k.key) return fail('Add a Resend key first, in Hiring settings or in Manage.');
      const dom = await ensureDomain(k.key, domainOf(d.fromEmail));
      patch.resend_domain_id = dom.id;
      patch.dns_records = dom.records;
      patch.domain_status = dom.status;
      patch.pending_since = dom.status === 'pending' ? new Date().toISOString() : null;
      if (dom.status === 'verified') patch.verified_at = new Date().toISOString();
    } else patch.domain_status = 'verified';
    const { error } = await c.adb.from('hiring_sender').upsert(patch, { onConflict: 'id' });
    if (error) return fail('Could not save the sender. Try again.');
    return getSenderStatus();
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Asks Resend to check the DNS records now. */
export async function verifySender(): Promise<ActionResult<SenderStatus>> {
  try {
    const c = await ctx();
    requireAdmin(c.user, 'verify the hiring sender');
    const s = await loadSender(c.adb);
    if (!s.resend_domain_id) return fail('Save a sender address first.');
    const k = await resolveKey(s);
    if (!k.key) return fail('No Resend key is set.');
    await verifyDomain(k.key, s.resend_domain_id);
    const d = await getDomain(k.key, s.resend_domain_id);
    await c.adb
      .from('hiring_sender')
      .update({ domain_status: d.status, dns_records: d.records, pending_since: d.status === 'pending' ? (s.pending_since ?? new Date().toISOString()) : null, ...(d.status === 'verified' ? { verified_at: new Date().toISOString() } : {}) })
      .eq('id', 1);
    return getSenderStatus();
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Sends one test email, only to the Admin's own address. */
export async function sendTestEmail(): Promise<ActionResult<{ to: string }>> {
  try {
    const c = await ctx();
    requireAdmin(c.user, 'send a test email');
    const s = await loadSender(c.adb);
    assertSenderVerified(s);
    const { data: me } = await c.adb.from('users_profile').select('work_email').eq('id', c.user.id).maybeSingle();
    const to = me?.work_email as string | null | undefined;
    if (!to) return fail('Add your work email in your profile first. The test goes only to you.');
    const st = await settings(c.adb);
    try {
      await sendHiringEmail(c.adb, { to, subject: 'Hiring email test', text: `This is a test of the hiring sender for ${st.company_name}.\n\nSent from ${fromLine(s)}.` }, s);
      await c.adb.from('hiring_sender').update({ last_test_at: new Date().toISOString(), last_test_ok: true }).eq('id', 1);
      return ok({ to });
    } catch (err) {
      await c.adb.from('hiring_sender').update({ last_test_at: new Date().toISOString(), last_test_ok: false }).eq('id', 1);
      throw err instanceof HiringError ? err : new HiringError('The test email failed.');
    }
  } catch (err) {
    return fromUnknownError(err);
  }
}
