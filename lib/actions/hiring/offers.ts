'use server';

import { headers } from 'next/headers';
import { z } from 'zod';
import { ctx, gate, logEvent, requireAdmin, settings, uuid, type Ctx } from './common';
import { fromLine } from './emailCore';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from '@/lib/actions/result';
import { assertCan } from '@/lib/auth/permissions';
import { getServerEnv } from '@/lib/env.server';
import { HiringError } from '@/lib/hiring/errors';
import { renderTemplate } from '@/lib/hiring/mergeFields';
import { canTransition, offerFields, renderOffer, type OfferFields } from '@/lib/hiring/offer';
import { buildPdf } from '@/lib/hiring/pdf';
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

async function letterText(c: Ctx, o: OfferRow, candidateName: string) {
  const st = await settings(c.adb);
  const sender = await loadSender(c.adb);
  const r = renderOffer(st.offer_template, o.fields, { candidateName, companyName: st.company_name, senderName: sender.from_name || st.company_name });
  if (r.missing.length) throw new HiringError(`The offer template uses a value that is empty: ${r.missing.join(', ')}.`);
  return r.text;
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

/** The letter as text and PDF, for the preview. Nothing is stored. */
export async function previewOffer(offerId: string): Promise<ActionResult<{ text: string; pdfBase64: string }>> {
  try {
    if (!uuid.safeParse(offerId).success) return fail('Bad request.');
    const c = await ctx();
    const { offer, openingId, candidate } = await loadOffer(c, offerId);
    await gate(c, 'hiring.view', openingId);
    const text = await letterText(c, offer, candidate.full_name);
    return ok({ text, pdfBase64: buildPdf(text).toString('base64') });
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
    const { offer, openingId } = await loadOffer(c, offerId);
    await gate(c, 'hiring.move', openingId);
    await letterText(c, offer, 'Candidate');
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

function expiryOf(f: OfferFields): Date {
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
    const text = await letterText(c, offer, candidate.full_name);
    const pdf = buildPdf(text);
    const path = `${offer.application_id}/${offer.id}-v${offer.version}.pdf`;
    const up = await c.adb.storage.from('hiring-offers').upload(path, pdf, { contentType: 'application/pdf', upsert: true });
    if (up.error) return fail('Could not store the offer PDF. Try again.');
    const { token, hash } = newOfferToken();
    await c.adb.from('offer_letters').update({ pdf_path: path, response_token_hash: hash, token_expires_at: expires.toISOString() }).eq('id', offerId).eq('status', 'Approved');
    const st = await settings(c.adb);
    const { data: tpl } = await c.adb.from('email_templates').select('id, subject, body').eq('kind', 'offer').order('name').limit(1).maybeSingle();
    if (!tpl) return fail('The offer email template is missing. Add one in Hiring settings.');
    const vals = mergeValues(
      { applicationId: offer.application_id, candidateName: candidate.full_name, email: candidate.email, tags: [], status: 'Active', openingTitle: title, offerLink: `${getServerEnv().APP_URL.replace(/\/$/, '')}/offer/${token}` },
      { companyName: st.company_name, senderName: sender.from_name || st.company_name },
    );
    const s = renderTemplate(tpl.subject, vals);
    const b = renderTemplate(tpl.body, vals);
    if (s.missing.length || b.missing.length) return fail(`The offer email uses a value that is empty: ${[...s.missing, ...b.missing].join(', ')}.`);
    const { data: row, error } = await c.adb
      .from('email_sends')
      .insert({ application_id: offer.application_id, template_id: tpl.id, from_email: fromLine(sender), to_email: candidate.email, subject: s.text, body_rendered: b.text, status: 'Queued', sent_by: c.user.id, confirmed_at: new Date().toISOString(), attachments: [{ filename: 'offer-letter.pdf', bucket: 'hiring-offers', path }] })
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
    assertSenderVerified(await loadSender(c.adb));
    // The link is shown once, so a reminder issues a fresh token and replaces the old one.
    const { token, hash } = newOfferToken();
    await c.adb.from('offer_letters').update({ response_token_hash: hash }).eq('id', offerId).eq('status', 'Sent');
    const sender = await loadSender(c.adb);
    const st = await settings(c.adb);
    const link = `${getServerEnv().APP_URL.replace(/\/$/, '')}/offer/${token}`;
    const { data: row } = await c.adb
      .from('email_sends')
      .insert({ application_id: offer.application_id, from_email: fromLine(sender), to_email: candidate.email, subject: `Reminder: your offer for ${title}`, body_rendered: `Hi,\n\nThis is a reminder about your offer for ${title} at ${st.company_name}. Use this link to accept or decline. It replaces the earlier link.\n\n${link}\n\nRegards,\n${sender.from_name || st.company_name}`, status: 'Queued', sent_by: c.user.id, confirmed_at: new Date().toISOString() })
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
  jobTitle?: string;
  candidate?: string;
  expiry?: string;
  text?: string;
}

async function byToken(token: string) {
  const adb = hdb(createAdminClient());
  const hash = hashToken(token);
  const { data } = await adb.from('offer_letters').select('id, application_id, status, fields, token_expires_at, response_token_hash, applications(candidates(full_name))').eq('response_token_hash', hash).maybeSingle();
  return { adb, hash, row: data as unknown as { id: string; application_id: string; status: string; fields: OfferFields; token_expires_at: string | null; response_token_hash: string | null; applications: { candidates: { full_name: string } } } | null };
}

export async function getOfferByToken(token: string): Promise<PublicOffer> {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return { state: 'unknown' };
  const { adb, hash, row } = await byToken(token);
  const state = offerTokenState(row, hash);
  if (!row || state === 'unknown') return { state: 'unknown' };
  const st = await settings(adb);
  const base = { state, status: row.status, company: st.company_name, jobTitle: row.fields.job_title, candidate: row.applications.candidates.full_name, expiry: row.fields.expiry_date };
  if (state !== 'ok') return base;
  const r = renderOffer(st.offer_template, row.fields, { candidateName: row.applications.candidates.full_name, companyName: st.company_name, senderName: st.company_name });
  return { ...base, text: r.text };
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
