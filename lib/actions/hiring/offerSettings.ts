'use server';

import { z } from 'zod';
import { ctx, requireAdmin } from './common';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from '@/lib/actions/result';
import { checkImage } from '@/lib/hiring/imageInfo';
import { DEFAULT_WORDING, resolveWording, wordingProblems, type Wording } from '@/lib/hiring/offerWording';
import { buildOfferPdf } from '@/lib/hiring/offerPdf';
import { loadBrandImage, loadOfferSettings, missingOfferItems, type OfferLetterSettings } from '@/lib/hiring/offerSettings';

const noDash = (s: string) => !/[\u2013\u2014]/.test(s);
const optional = (max: number) => z.string().trim().max(max).refine(noDash, 'Use a hyphen, not a long dash.').optional().default('');

const detailsInput = z.object({
  company_name: z.string().trim().min(1, 'Add the company name.').max(120),
  company_email: z.string().trim().toLowerCase().email('Enter a valid company email.').max(200).or(z.literal('')).default(''),
  company_phone: z.string().trim().max(40).refine((v) => v === '' || /^[+\d][\d\s()-]{5,}$/.test(v), 'Enter one phone number.').default(''),
  company_address: optional(300),
  company_website: z.string().trim().max(200).default(''),
  signatory_name: optional(120),
  signatory_title: optional(120),
  default_comp_label: z.enum(['Stipend', 'Salary']),
  default_working_days_hours: optional(200),
  default_probation_months: z.number().int().min(0).max(24),
  default_notice_days: z.number().int().min(0).max(365),
  default_acceptance_days: z.number().int().min(1).max(60),
});

export async function saveOfferLetterDetails(raw: z.input<typeof detailsInput>): Promise<ActionResult<undefined>> {
  try {
    const p = detailsInput.safeParse(raw);
    if (!p.success) return fromZodError(p.error);
    const c = await ctx();
    requireAdmin(c.user, 'change the offer letter settings');
    const { company_name, ...d } = p.data;
    let site = d.company_website;
    if (site && !/^https?:\/\//i.test(site)) site = `https://${site}`;
    if (site && !/^https?:\/\/[^\s<>"']+$/i.test(site)) return fail('Enter a valid website.', { company_website: 'Enter a valid website.' });
    const now = new Date().toISOString();
    const e = (v: string) => v || null;
    const { error } = await c.adb.from('offer_letter_settings').upsert(
      {
        id: 1,
        company_email: e(d.company_email),
        company_phone: e(d.company_phone),
        company_address: e(d.company_address),
        company_website: e(site),
        signatory_name: e(d.signatory_name),
        signatory_title: e(d.signatory_title),
        default_comp_label: d.default_comp_label,
        default_working_days_hours: e(d.default_working_days_hours),
        default_probation_months: d.default_probation_months,
        default_notice_days: d.default_notice_days,
        default_acceptance_days: d.default_acceptance_days,
        updated_by: c.user.id,
        updated_at: now,
      },
      { onConflict: 'id' },
    );
    if (error) return fail('Could not save the offer letter settings.');
    await c.adb.from('hiring_settings').update({ company_name, updated_by: c.user.id, updated_at: now }).eq('id', 1);
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const wordingInput = z.object({
  greeting: z.string().trim().min(1).max(300),
  heading: z.string().trim().min(1).max(300),
  intro: z.string().trim().min(1).max(1200),
  terms_intro: z.string().trim().min(1).max(300),
  terms: z.array(z.object({ text: z.string().trim().min(1, 'A term cannot be empty.').max(600), enabled: z.boolean() })).min(1, 'Keep at least one term.').max(20),
  provisional: z.string().trim().min(1).max(1200),
  acceptance_window: z.string().trim().min(1).max(1200),
  sign_off: z.array(z.string().trim().min(1).max(120)).length(3),
  acceptance_label: z.string().trim().min(1).max(80),
  acceptance_statement: z.string().trim().min(1).max(600),
});

export async function saveOfferWording(raw: z.input<typeof wordingInput>): Promise<ActionResult<undefined>> {
  try {
    const p = wordingInput.safeParse(raw);
    if (!p.success) return fromZodError(p.error);
    const c = await ctx();
    requireAdmin(c.user, 'change the offer letter wording');
    const problems = wordingProblems(p.data as Wording);
    if (problems.length) return fail(problems[0]!, { wording: problems.join(' ') });
    const { error } = await c.adb.from('offer_letter_settings').upsert({ id: 1, wording: p.data, updated_by: c.user.id, updated_at: new Date().toISOString() }, { onConflict: 'id' });
    return error ? fail('Could not save the wording.') : ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function resetOfferWording(): Promise<ActionResult<{ wording: Wording }>> {
  try {
    const c = await ctx();
    requireAdmin(c.user, 'reset the offer letter wording');
    const { error } = await c.adb.from('offer_letter_settings').upsert({ id: 1, wording: {}, updated_by: c.user.id, updated_at: new Date().toISOString() }, { onConflict: 'id' });
    return error ? fail('Could not reset the wording.') : ok({ wording: DEFAULT_WORDING });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const kindSchema = z.enum(['logo', 'signature']);

/** Stores the logo or signature in the private hiring-offers bucket. Checks the real bytes; the file is never logged. */
export async function uploadOfferImage(form: FormData): Promise<ActionResult<{ updatedAt: string }>> {
  try {
    const kind = kindSchema.safeParse(form.get('kind'));
    const file = form.get('file');
    if (!kind.success || !(file instanceof File)) return fail('Choose an image to upload.');
    const c = await ctx();
    requireAdmin(c.user, 'upload offer letter images');
    if (file.size > 1024 * 1024) return fail('That image is over 1 MB. Use a smaller file.');
    const bytes = Buffer.from(await file.arrayBuffer());
    const chk = checkImage(bytes);
    if (!chk.ok) return fail(chk.message);
    const ext = chk.info.type === 'png' ? 'png' : 'jpg';
    const path = `branding/${kind.data}.${ext}`;
    const cur = await loadOfferSettings(c.adb);
    const old = kind.data === 'logo' ? cur.logo_path : cur.signature_path;
    const up = await c.adb.storage.from('hiring-offers').upload(path, bytes, { contentType: chk.info.type === 'png' ? 'image/png' : 'image/jpeg', upsert: true });
    if (up.error) return fail('Could not store the image. Try again.');
    if (old && old !== path) await c.adb.storage.from('hiring-offers').remove([old]);
    const now = new Date().toISOString();
    const { error } = await c.adb.from('offer_letter_settings').upsert({ id: 1, [kind.data === 'logo' ? 'logo_path' : 'signature_path']: path, images_updated_at: now, updated_by: c.user.id, updated_at: now }, { onConflict: 'id' });
    return error ? fail('Could not save the image.') : ok({ updatedAt: now });
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function removeOfferImage(kind: 'logo' | 'signature'): Promise<ActionResult<undefined>> {
  try {
    const k = kindSchema.safeParse(kind);
    if (!k.success) return fail('Bad request.');
    const c = await ctx();
    requireAdmin(c.user, 'remove offer letter images');
    const cur = await loadOfferSettings(c.adb);
    const old = k.data === 'logo' ? cur.logo_path : cur.signature_path;
    if (old) await c.adb.storage.from('hiring-offers').remove([old]);
    const now = new Date().toISOString();
    const { error } = await c.adb.from('offer_letter_settings').upsert({ id: 1, [k.data === 'logo' ? 'logo_path' : 'signature_path']: null, images_updated_at: now, updated_by: c.user.id, updated_at: now }, { onConflict: 'id' });
    return error ? fail('Could not remove the image.') : ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** A 60 second link to show the thumbnail in Settings. */
export async function getOfferImageUrl(kind: 'logo' | 'signature'): Promise<ActionResult<{ url: string | null }>> {
  try {
    const k = kindSchema.safeParse(kind);
    if (!k.success) return fail('Bad request.');
    const c = await ctx();
    requireAdmin(c.user, 'see offer letter images');
    const cur = await loadOfferSettings(c.adb);
    const path = k.data === 'logo' ? cur.logo_path : cur.signature_path;
    if (!path) return ok({ url: null });
    const { data } = await c.adb.storage.from('hiring-offers').createSignedUrl(path, 60);
    return ok({ url: data?.signedUrl ?? null });
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** A sample letter built from the saved settings and the given (unsaved) wording, for the live preview. */
export async function previewOfferLetterSample(wording?: z.input<typeof wordingInput>): Promise<ActionResult<{ pdfBase64: string; missing: string[] }>> {
  try {
    const c = await ctx();
    requireAdmin(c.user, 'preview the offer letter');
    let w: unknown = undefined;
    if (wording) {
      const p = wordingInput.safeParse(wording);
      if (!p.success) return fromZodError(p.error);
      const problems = wordingProblems(p.data as Wording);
      if (problems.length) return fail(problems[0]!);
      w = p.data;
    }
    const os: OfferLetterSettings = await loadOfferSettings(c.adb);
    const { data: st } = await c.adb.from('hiring_settings').select('company_name').eq('id', 1).maybeSingle();
    const pdf = await buildOfferPdf({
      fields: {
        position: 'Sample Role',
        candidate_address: 'Flat 1, Sample Street, Sample City, Sample State 000000',
        comp_label: os.default_comp_label,
        comp_amount: 120000,
        joining_date: '2026-12-05',
        working_days_hours: os.default_working_days_hours || 'Monday to Friday, 10:00 am to 6:00 pm',
        probation_months: os.default_probation_months,
        notice_days: os.default_notice_days,
        acceptance_days: os.default_acceptance_days,
        issue_date: '2026-12-01',
        expiry_date: '2026-12-08',
        signatory_name: os.signatory_name || 'Sample Signatory',
        signatory_title: os.signatory_title || 'Sample Title',
      },
      candidate: { name: 'Asha Sample', email: 'candidate@example.com' },
      settings: { companyName: (st as { company_name: string } | null)?.company_name || 'Sample Company', company_email: os.company_email, company_phone: os.company_phone, company_address: os.company_address, company_website: os.company_website, wording: w ?? os.wording },
      logo: await loadBrandImage(c.adb, os.logo_path),
      signature: await loadBrandImage(c.adb, os.signature_path),
      placeholders: true,
    });
    return ok({ pdfBase64: pdf.toString('base64'), missing: missingOfferItems(os) });
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function currentWording(): Promise<Wording> {
  const c = await ctx();
  requireAdmin(c.user, 'see the offer letter wording');
  return resolveWording((await loadOfferSettings(c.adb)).wording);
}
