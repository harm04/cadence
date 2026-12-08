'use server';

import { headers } from 'next/headers';
import { z } from 'zod';
import { ctx, gate, logEvent, requireAdmin, settings, uuid, type Ctx } from './common';
import { fromLine } from './emailCore';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from '@/lib/actions/result';
import { assertCan } from '@/lib/auth/permissions';
import { getServerEnv } from '@/lib/env.server';
import { HiringError } from '@/lib/hiring/errors';
import { loadBrand } from '@/lib/hiring/brand';
import { composeEmail } from '@/lib/hiring/compose';
import { canTransition, normaliseOfferFields, offerFields, type OfferFields } from '@/lib/hiring/offer';
import { formatLongDate, formatRupees, offerFileName } from '@/lib/hiring/offerFormat';
import { buildOfferPdf } from '@/lib/hiring/offerPdf';
import { loadBrandImage, loadOfferSettings, missingOfferItems } from '@/lib/hiring/offerSettings';
import { loadSystemTemplate } from '@/lib/hiring/templateStore';
import { dispatchQueued } from '@/lib/hiring/queue';
import { mergeValues } from '@/lib/hiring/recipients';
import { loadSender } from '@/lib/hiring/sender';
import { assertSenderVerified } from '@/lib/hiring/senderGate';
import { hashToken, newOfferToken, offerTokenState } from '@/lib/hiring/tokens';
import { createAdminClient } from '@/lib/supabase/admin';
import { hdb } from '@/lib/hiring/db';

interface OfferRow {
  id: string;
  application_id: string;
  version: number;
  fields: OfferFields;
  pdf_path: string | null;
  status: string;
}

async function loadOffer(c: Ctx, id: string): Promise<{ offer: OfferRow; openingId: string; candidate: { full_name: string; email: string | null; tags: string[] }; title: string }> {
  const { data } = await c.db.from('offer_letters').select('id, application_id, version, fields, pdf_path, status, applications(opening_id, candidates(full_name, email, tags), job_openings(title))').eq('id', id).maybeSingle();
  const r = data as unknown as (OfferRow & { applications: { opening_id: string; candidates: { full_name: string; email: string | null; tags: string[] }; job_openings: { title: string } } }) | null;
  if (!r) throw new HiringError('Offer not found or you do not have access.');
  return { offer: r, openingId: r.applications.opening_id, candidate: r.applications.candidates, title: r.applications.job_openings.title };
}

/** The letter as a PDF for this offer. With `placeholders` a draft still previews when company details are missing. */
async function buildLetter(c: Ctx, o: OfferRow, candidate: { full_name: string; email: string | null }, opts: { placeholders: boolean }): Promise<{ pdf: Buffer; missing: string[] }> {
  const st = await settings(c.adb);
  const os = await loadOfferSettings(c.adb);
  const parsed = offerFields.safeParse(o.fields);
  if (!parsed.success) throw new HiringError('This offer was written in the old format. Withdraw it and draft a new version.');
  const f = parsed.data;
  const missing = missingOfferItems(os, f);
  if (!opts.placeholders && missing.length) throw new HiringError(`Finish the Offer letter settings first: ${missing.join(', ')}.`);
  const pdf = await buildOfferPdf({
    fields: f,
    candidate: { name: candidate.full_name, email: candidate.email ?? '' },
    settings: { companyName: st.company_name, company_email: os.company_email, company_phone: os.company_phone, company_address: os.company_address, company_website: os.company_website, wording: os.wording },
    logo: await loadBrandImage(c.adb, os.logo_path),
    signature: await loadBrandImage(c.adb, os.signature_path),
    placeholders: opts.placeholders,
  });
  return { pdf, missing };
}

const draftInput = z.object({ applicationId: uuid, fields: offerFields });

/** Creates or updates the Draft. Once an offer is out or approved, withdraw it to start a new version. */
export async function draftOffer(raw: z.input<typeof draftInput>): Promise<ActionResult<{ id: string; version: number }>> {
  try {
    const p = draftInput.safeParse(raw);
    if (!p.success) return fromZodError(p.error);
    const c = await ctx();
    const { data: app } = await c.db.from('applications').select('opening_id').eq('id', p.data.applicationId).maybeSingle();
    if (!app) return fail('Candidate not found or no access.');
    await gate(c, 'hiring.move', app.opening_id);
    const { data: last } = await c.db.from('offer_letters').select('id, version, status').eq('application_id', p.data.applicationId).order('version', { ascending: false }).limit(1).maybeSingle();
    if (last && ['Pending approval', 'Approved', 'Sent'].includes(last.status)) return fail(`Version ${last.version} is ${last.status.toLowerCase()}. Withdraw it before starting a new version.`);
    if (last?.status === 'Draft') {
      const { error } = await c.db.from('offer_letters').update({ fields: p.data.fields }).eq('id', last.id);
      return error ? fail('Could not save the draft.') : ok({ id: last.id as string, version: last.version as number });
    }
    if (last?.status === 'Accepted') return fail('This offer was already accepted.');
    const version = ((last?.version as number | undefined) ?? 0) + 1;
    const { data, error } = await c.db.from('offer_letters').insert({ application_id: p.data.applicationId, version, fields: p.data.fields, created_by: c.user.id }).select('id').single();
    if (error || !data) return fail('Could not save the draft.');
    await logEvent(c, p.data.applicationId, 'offer_drafted', { payload: { version } });
    return ok({ id: data.id as string, version });
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** The real letter as a PDF, for the preview. Nothing is stored. Missing settings are listed and shown as placeholders. */
export async function previewOffer(offerId: string): Promise<ActionResult<{ pdfBase64: string; missing: string[] }>> {
  try {
    if (!uuid.safeParse(offerId).success) return fail('Bad request.');
    const c = await ctx();
    const { offer, openingId, candidate } = await loadOffer(c, offerId);
    await gate(c, 'hiring.view', openingId);
    const r = await buildLetter(c, offer, candidate, { placeholders: true });
    return ok({ pdfBase64: r.pdf.toString('base64'), missing: r.missing });
  } catch (err) {
    return fromUnknownError(err);
  }
}

async function transition(c: Ctx, offerId: string, to: string, patch: Record<string, unknown> = {}) {
  const { offer, openingId } = await loadOffer(c, offerId);
  if (!canTransition(offer.status, to)) throw new HiringError(`An offer that is ${offer.status.toLowerCase()} cannot become ${to.toLowerCase()}.`);
  const { data, error } = await c.db.from('offer_letters').update({ status: to, ...patch }).eq('id', offerId).eq('status', offer.status).select('id');
  if (error || !data?.length) throw new HiringError('Could not update the offer. It may have changed. Reload and try again.');
  return { offer, openingId };
}

export async function submitOffer(offerId: string): Promise<ActionResult<undefined>> {
  try {
    if (!uuid.safeParse(offerId).success) return fail('Bad request.');
    const c = await ctx();
    const { offer, openingId, candidate } = await loadOffer(c, offerId);
    await gate(c, 'hiring.move', openingId);
    await buildLetter(c, offer, candidate, { placeholders: true });
    const t = await transition(c, offerId, 'Pending approval');
    await logEvent(c, t.offer.application_id, 'offer_submitted', { payload: { version: offer.version } });
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function approveOffer(offerId: string): Promise<ActionResult<undefined>> {
  try {
    if (!uuid.safeParse(offerId).success) return fail('Bad request.');
    const c = await ctx();
    assertCan(c.user, 'hiring.offer.approve');
    const t = await transition({ ...c, db: c.adb }, offerId, 'Approved', { approved_by: c.user.id, approved_at: new Date().toISOString() });
    await logEvent(c, t.offer.application_id, 'offer_approved', { payload: { version: t.offer.version } });
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Admin sends a pending offer back to Draft with the Draft status so the manager can edit. */
export async function returnOffer(offerId: string): Promise<ActionResult<undefined>> {
  try {
    if (!uuid.safeParse(offerId).success) return fail('Bad request.');
    const c = await ctx();
    requireAdmin(c.user, 'send an offer back for changes');
    await transition({ ...c, db: c.adb }, offerId, 'Draft');
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

function expiryOf(f: Pick<OfferFields, 'expiry_date'>): Date {
  return new Date(`${f.expiry_date}T23:59:59+05:30`);
}

/** Sends the approved offer: PDF attached, one single-use link to accept or decline. */
export async function sendOffer(offerId: string): Promise<ActionResult<{ expiresAt: string }>> {
  try {
    if (!uuid.safeParse(offerId).success) return fail('Bad request.');
    const c = await ctx();
    const { offer, openingId, candidate, title } = await loadOffer(c, offerId);
    await gate(c, 'hiring.email', openingId);
    if (offer.status !== 'Approved') return fail('An Admin has to approve this offer before it can be sent.');
    if (!candidate.email) return fail('This candidate has no email address.');
    if ((candidate.tags ?? []).includes('email-bounced')) return fail('Emails to this candidate bounced. Fix the address first.');
    const sender = await loadSender(c.adb);
    assertSenderVerified(sender);
    const expires = expiryOf(offer.fields);
    if (expires.getTime() < Date.now()) return fail('The expiry date has passed. Withdraw and draft a new version.');
    // Build first: if the letter cannot be made, nothing is stored, no link is issued, nothing is queued.
    const { pdf } = await buildLetter(c, offer, candidate, { placeholders: false });
    const path = `${offer.application_id}/${offer.id}-v${offer.version}.pdf`;
    const up = await c.adb.storage.from('hiring-offers').upload(path, pdf, { contentType: 'application/pdf', upsert: true });
    if (up.error) return fail('Could not store the offer PDF. Try again.');
    const st = await settings(c.adb);
    const tpl = await loadSystemTemplate(c.adb, 'offer');
    const brand = await loadBrand(c.adb);
    const { token, hash } = newOfferToken();
    const vals = mergeValues(
      { applicationId: offer.application_id, candidateName: candidate.full_name, email: candidate.email, tags: [], status: 'Active', openingTitle: title, offerLink: `${getServerEnv().APP_URL.replace(/\/$/, '')}/offer/${token}` },
      { companyName: st.company_name, senderName: sender.from_name || st.company_name },
    );
    const mail = composeEmail(tpl, vals, brand);
    if (!mail.ok) return fail(`The offer email uses a value that is empty: ${mail.missing.join(', ')}.`);
    await c.adb.from('offer_letters').update({ pdf_path: path, response_token_hash: hash, token_expires_at: expires.toISOString() }).eq('id', offerId).eq('status', 'Approved');
    const { data: row, error } = await c.adb
      .from('email_sends')
      .insert({ application_id: offer.application_id, template_id: tpl.id, from_email: fromLine(sender), to_email: candidate.email, subject: mail.subject, body_rendered: mail.text, body_html: mail.html, status: 'Queued', sent_by: c.user.id, confirmed_at: new Date().toISOString(), attachments: [{ filename: offerFileName(candidate.full_name), bucket: 'hiring-offers', path, content_type: 'application/pdf' }] })
      .select('id')
      .single();
    if (error || !row) return fail('Could not queue the offer email.');
    const r = await dispatchQueued(c.adb, { ids: [row.id as string] });
    if (!r.sent) {
      await c.adb.from('email_sends').update({ status: 'Cancelled' }).eq('id', row.id);
      await c.adb.from('offer_letters').update({ response_token_hash: null }).eq('id', offerId);
      return fail('The offer email did not go out. Nothing was sent to the candidate. Try again.');
    }
    await c.adb.from('offer_letters').update({ status: 'Sent', sent_at: new Date().toISOString() }).eq('id', offerId).eq('status', 'Approved');
    const { data: offerStage } = await c.adb.from('opening_stages').select('id').eq('opening_id', openingId).eq('kind', 'offer').maybeSingle();
    if (offerStage) {
      const { data: moved } = await c.adb.from('applications').update({ stage_id: offerStage.id, stage_entered_at: new Date().toISOString() }).eq('id', offer.application_id).eq('status', 'Active').neq('stage_id', offerStage.id).select('id');
      if (moved?.length) await logEvent(c, offer.application_id, 'stage_change', { to: offerStage.id, payload: { via: 'offer_sent' } });
    }
    await logEvent(c, offer.application_id, 'offer_sent', { payload: { version: offer.version } });
    return ok({ expiresAt: expires.toISOString() });
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Sends a reminder with a fresh link. The earlier link stops working. Only for offers that are out and not expired. */
export async function remindOffer(offerId: string): Promise<ActionResult<undefined>> {
  try {
    if (!uuid.safeParse(offerId).success) return fail('Bad request.');
    const c = await ctx();
    const { offer, openingId, candidate, title } = await loadOffer(c, offerId);
    await gate(c, 'hiring.email', openingId);
    if (offer.status !== 'Sent' || !candidate.email) return fail('Only a sent offer can be reminded.');
    const sender = await loadSender(c.adb);
    assertSenderVerified(sender);
    // The letter goes again: the stored PDF of the sent version, rebuilt first if the file is missing.
    let path = offer.pdf_path;
    if (!path || !(await loadBrandImage(c.adb, path))) {
      const { pdf } = await buildLetter(c, offer, candidate, { placeholders: false });
      path = `${offer.application_id}/${offer.id}-v${offer.version}.pdf`;
      const up = await c.adb.storage.from('hiring-offers').upload(path, pdf, { contentType: 'application/pdf', upsert: true });
      if (up.error) return fail('Could not store the offer PDF. Try again.');
      await c.adb.from('offer_letters').update({ pdf_path: path }).eq('id', offerId);
    }
    const st = await settings(c.adb);
    const tpl = await loadSystemTemplate(c.adb, 'offer_reminder');
    const brand = await loadBrand(c.adb);
    // The link is shown once, so a reminder issues a fresh token and replaces the old one.
    const { token, hash } = newOfferToken();
    const link = `${getServerEnv().APP_URL.replace(/\/$/, '')}/offer/${token}`;
    const vals = mergeValues({ applicationId: offer.application_id, candidateName: candidate.full_name, email: candidate.email, tags: [], status: 'Active', openingTitle: title, offerLink: link }, { companyName: st.company_name, senderName: sender.from_name || st.company_name });
    const mail = composeEmail(tpl, vals, brand);
    if (!mail.ok) return fail(`The reminder email uses a value that is empty: ${mail.missing.join(', ')}.`);
    await c.adb.from('offer_letters').update({ response_token_hash: hash }).eq('id', offerId).eq('status', 'Sent');
    const { data: row } = await c.adb
      .from('email_sends')
      .insert({ application_id: offer.application_id, template_id: tpl.id, from_email: fromLine(sender), to_email: candidate.email, subject: mail.subject, body_rendered: mail.text, body_html: mail.html, status: 'Queued', sent_by: c.user.id, confirmed_at: new Date().toISOString(), attachments: [{ filename: offerFileName(candidate.full_name), bucket: 'hiring-offers', path, content_type: 'application/pdf' }] })
      .select('id')
      .single();
    if (row) await dispatchQueued(c.adb, { ids: [row.id as string] });
    await logEvent(c, offer.application_id, 'offer_reminded');
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function withdrawOffer(offerId: string): Promise<ActionResult<undefined>> {
  try {
    if (!uuid.safeParse(offerId).success) return fail('Bad request.');
    const c = await ctx();
    const { offer, openingId } = await loadOffer(c, offerId);
    await gate(c, 'hiring.move', openingId);
    await transition(c, offerId, 'Withdrawn', { response_token_hash: null });
    await logEvent(c, offer.application_id, 'offer_withdrawn', { payload: { version: offer.version } });
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

// ---- Public: the candidate's page. No sign-in; the token is the key. ----

export interface PublicOffer {
  state: 'ok' | 'unknown' | 'expired' | 'used' | 'voided';
  status?: string;
  company?: string;
  position?: string;
  candidate?: string;
  expiry?: string;
  /** Shown on the page for a live link. */
  details?: { label: string; value: string }[];
}

async function byToken(token: string) {
  const adb = hdb(createAdminClient());
  const hash = hashToken(token);
  const { data } = await adb.from('offer_letters').select('id, application_id, status, fields, token_expires_at, response_token_hash, applications(candidates(full_name))').eq('response_token_hash', hash).maybeSingle();
  return { adb, hash, row: data as unknown as { id: string; application_id: string; status: string; fields: unknown; token_expires_at: string | null; response_token_hash: string | null; applications: { candidates: { full_name: string } } } | null };
}

export async function getOfferByToken(token: string): Promise<PublicOffer> {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return { state: 'unknown' };
  const { adb, hash, row } = await byToken(token);
  const state = offerTokenState(row, hash);
  if (!row || state === 'unknown') return { state: 'unknown' };
  const st = await settings(adb);
  const f = normaliseOfferFields(row.fields);
  const base = { state, status: row.status, company: st.company_name, position: f.position, candidate: row.applications.candidates.full_name, expiry: f.expiry_date };
  if (state !== 'ok') return base;
  const details = [
    { label: 'Position', value: f.position ?? '' },
    { label: f.comp_label ?? 'Salary', value: f.comp_amount ? formatRupees(f.comp_amount) : '' },
    { label: 'Joining date', value: formatLongDate(f.joining_date) },
    { label: 'Working days and hours', value: f.working_days_hours ?? '' },
  ].filter((d) => d.value);
  return { ...base, details };
}

/** Accept or decline. Works once: the row is updated only while it is still Sent. */
export async function respondToOffer(token: string, decision: 'accept' | 'decline', reason?: string): Promise<ActionResult<{ decision: 'accept' | 'decline' }>> {
  try {
    if (typeof token !== 'string' || token.length < 20 || token.length > 100 || !['accept', 'decline'].includes(decision)) return fail('This link is not valid.');
    const { adb, hash, row } = await byToken(token);
    const state = offerTokenState(row, hash);
    if (state === 'expired') return fail('This offer has expired. Please contact the hiring team.');
    if (state === 'used') return fail('This offer has already been answered.');
    if (state !== 'ok' || !row) return fail('This link is not valid.');
    const ip = ((await headers()).get('x-forwarded-for') ?? '').split(',')[0]?.trim().slice(0, 64) || null;
    const accepted = decision === 'accept';
    const { data } = await adb
      .from('offer_letters')
      .update({ status: accepted ? 'Accepted' : 'Declined', responded_at: new Date().toISOString(), response_ip: ip, decline_reason: accepted ? null : (reason ?? '').trim().slice(0, 500) || null })
      .eq('id', row.id)
      .eq('status', 'Sent')
      .eq('response_token_hash', hash)
      .select('id');
    if (!data?.length) return fail('This offer has already been answered.');
    await adb.from('application_events').insert({ application_id: row.application_id, kind: accepted ? 'offer_accepted' : 'offer_declined', payload: { via: 'link' } });
    return ok({ decision });
  } catch (err) {
    return fromUnknownError(err);
  }
}
