'use server';

import { z } from 'zod';
import { ctx, requireAdmin, settings, uuid } from './common';
import { confirmWithToken, fromLine, prepareCore, type Prepared } from './emailCore';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from '@/lib/actions/result';
import { HiringError } from '@/lib/hiring/errors';
import { loadBrand } from '@/lib/hiring/brand';
import { composeEmail } from '@/lib/hiring/compose';
import { renderEmail } from '@/lib/hiring/emailHtml';
import { SAMPLE_VALUES } from '@/lib/hiring/mergeFields';
import { encryptKey, ensureDomain, getDomain, loadSender, resolveKey, sendHiringEmail, smtpErrorMessage, smtpLoginCheck, verifyDomain, type DnsRecord } from '@/lib/hiring/sender';
import { encryptSecret } from '@/lib/settings';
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

export interface SenderStatus {
  ready: boolean;
  /** Only filled for Admins. */
  detail: null | {
    provider: 'resend' | 'smtp';
    smtp_pass_last4: string | null;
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
    const provider = s.provider ?? 'smtp';
    const k = provider === 'resend' ? await resolveKey(s) : { key: null, source: 'none' as const };
    return ok({
      ready: senderReady(s),
      detail: {
        provider,
        smtp_pass_last4: s.smtp_pass_last4 ?? null,
        from_email: s.from_email,
        from_name: s.from_name,
        reply_to: s.reply_to,
        domain_status: s.domain_status,
        dns_records: s.dns_records ?? [],
        key_source: k.source,
        key_last4: k.source === 'none' || !k.key ? null : `****${k.key.slice(-4)}`,
        last_test_at: s.last_test_at,
        last_test_ok: s.last_test_ok,
      },
    });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const senderInput = z.object({
  provider: z.enum(['smtp', 'resend']).optional().default('smtp'),
  fromEmail: z.string().trim().toLowerCase().email('Enter a valid sender address.').max(200),
  fromName: z.string().trim().max(100).optional().default(''),
  replyTo: z.string().trim().toLowerCase().email('Enter a valid reply-to address.').max(200).or(z.literal('')).optional().default(''),
  /** Resend only: optional dedicated key. Left empty keeps the current choice. */
  apiKey: z.string().trim().max(300).optional().default(''),
  clearDedicatedKey: z.boolean().optional().default(false),
  /** Google SMTP only: the app password. Left empty keeps the saved one. */
  appPassword: z.string().max(100).optional().default(''),
  removePassword: z.boolean().optional().default(false),
});

/** Saves the hiring sender. SMTP is verified by a real login and test message; Resend by its domain DNS. */
export async function saveSender(input: z.input<typeof senderInput>): Promise<ActionResult<SenderStatus>> {
  try {
    const p = senderInput.safeParse(input);
    if (!p.success) return fromZodError(p.error);
    const c = await ctx();
    requireAdmin(c.user, 'change the hiring sender');
    const d = p.data;
    const prev = await loadSender(c.adb);
    const providerChanged = (prev.provider ?? 'resend') !== d.provider;
    const patch: Record<string, unknown> = { id: 1, provider: d.provider, from_email: d.fromEmail, from_name: d.fromName || null, reply_to: d.replyTo || null, updated_by: c.user.id, updated_at: new Date().toISOString() };
    if (d.provider === 'smtp') {
      const pass = d.appPassword.replace(/\s+/g, '');
      if (pass) {
        if (pass.length < 8) return fail('That app password looks too short.', { appPassword: 'Paste the 16 character app password.' });
        patch.smtp_pass_enc = encryptSecret(pass);
        patch.smtp_pass_last4 = pass.slice(-4);
      } else if (d.removePassword) {
        patch.smtp_pass_enc = null;
        patch.smtp_pass_last4 = null;
      }
      const passwordChanged = 'smtp_pass_enc' in patch;
      const unchanged = !providerChanged && !passwordChanged && (prev.from_email ?? '').toLowerCase() === d.fromEmail;
      patch.domain_status = unchanged ? prev.domain_status : statusAfterChange(prev, d.fromEmail, { passwordChanged, providerChanged });
      if (patch.domain_status !== 'verified') patch.verified_at = null;
      patch.smtp_host = 'smtp.gmail.com';
      patch.smtp_port = 465;
      const { error } = await c.adb.from('hiring_sender').upsert(patch, { onConflict: 'id' });
      if (error) return fail('Could not save the sender. Try again.');
      return getSenderStatus();
    }
    if (d.apiKey) {
      if (d.apiKey.length < 10) return fail('That key looks too short.', { apiKey: 'Paste the full Resend key.' });
      patch.api_key_enc = encryptKey(d.apiKey);
    } else if (d.clearDedicatedKey) patch.api_key_enc = null;
    const keyChanged = 'api_key_enc' in patch;
    let status = statusAfterChange(prev, d.fromEmail, { providerChanged });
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

async function adminWorkEmail(c: Awaited<ReturnType<typeof ctx>>): Promise<string | null> {
  const { data: me } = await c.adb.from('users_profile').select('work_email').eq('id', c.user.id).maybeSingle();
  return ((me?.work_email as string | null | undefined) ?? '').trim() || null;
}

/** Google SMTP: log in, then send one test message to the signed-in Admin only. Success makes the sender Verified. */
export async function verifySmtpSender(): Promise<ActionResult<SenderStatus>> {
  try {
    const c = await ctx();
    requireAdmin(c.user, 'verify the hiring sender');
    const s = await loadSender(c.adb);
    if ((s.provider ?? 'resend') !== 'smtp') return fail('This sender is not set to Google SMTP.');
    if (!s.from_email) return fail('Save the sender address first.');
    const to = await adminWorkEmail(c);
    if (!to) return fail('Add your work email in your profile first. The test goes only to you, and nothing was verified.');
    const now = () => new Date().toISOString();
    const login = await smtpLoginCheck(s);
    if (!login.ok) {
      await c.adb.from('hiring_sender').update({ domain_status: login.kind === 'login' ? 'failed' : 'pending', last_test_at: now(), last_test_ok: false }).eq('id', 1);
      return fail(login.message);
    }
    const st = await settings(c.adb);
    const brand = await loadBrand(c.adb);
    const body = `This is a test of the hiring sender for ${st.company_name}.\n\nSent from ${fromLine(s)}. If you can read this, Google SMTP works.`;
    const mail = renderEmail({ subject: 'Hiring email test', heading: 'Hiring email test', body, brand });
    try {
      await sendHiringEmail(c.adb, { to, subject: 'Hiring email test', text: mail.text, html: mail.html }, s, { skipGate: true });
    } catch (err) {
      await c.adb.from('hiring_sender').update({ domain_status: 'pending', last_test_at: now(), last_test_ok: false }).eq('id', 1);
      return fail(err instanceof HiringError ? err.message : smtpErrorMessage(err));
    }
    await c.adb.from('hiring_sender').update({ domain_status: 'verified', verified_at: now(), last_test_at: now(), last_test_ok: true }).eq('id', 1);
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
    const to = await adminWorkEmail(c);
    if (!to) return fail('Add your work email in your profile first. The test goes only to you.');
    const st = await settings(c.adb);
    const brand = await loadBrand(c.adb);
    const mail = renderEmail({ subject: 'Hiring email test', heading: 'Hiring email test', body: `This is a test of the hiring sender for ${st.company_name}.\n\nSent from ${fromLine(s)}.`, brand });
    try {
      await sendHiringEmail(c.adb, { to, subject: 'Hiring email test', text: mail.text, html: mail.html }, s);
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

/** Sends the saved version of a template, filled with sample values, to the signed-in Admin only. */
export async function sendTemplateTest(templateId: string): Promise<ActionResult<{ to: string }>> {
  try {
    if (!uuid.safeParse(templateId).success) return fail('Bad request.');
    const c = await ctx();
    requireAdmin(c.user, 'send a test email');
    const s = await loadSender(c.adb);
    assertSenderVerified(s);
    const to = await adminWorkEmail(c);
    if (!to) return fail('Add your work email in your profile first. The test goes only to you.');
    const { data: t } = await c.adb.from('email_templates').select('subject, body, heading, button_label, button_link').eq('id', templateId).maybeSingle();
    if (!t) return fail('That template was not found.');
    const st = await settings(c.adb);
    const brand = await loadBrand(c.adb);
    const out = composeEmail(t, { ...SAMPLE_VALUES, company_name: st.company_name }, brand);
    if (!out.ok) return fail(`The template uses a value that has no sample: ${out.missing.join(', ')}.`);
    try {
      await sendHiringEmail(c.adb, { to, subject: out.subject, text: out.text, html: out.html }, s);
    } catch (err) {
      throw err instanceof HiringError ? err : new HiringError('The test email failed.');
    }
    return ok({ to });
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Company name, address, website and logo link for previews. Safe for any staff member. */
export async function getEmailBrand(): Promise<ActionResult<{ companyName: string; logoUrl: string | null; address: string | null; website: string | null }>> {
  try {
    const c = await ctx();
    return ok(await loadBrand(c.adb));
  } catch (err) {
    return fromUnknownError(err);
  }
}
