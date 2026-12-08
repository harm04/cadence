import 'server-only';
import type { HDb } from '@/lib/hiring/db';

export interface OfferLetterSettings {
  company_email: string | null;
  company_phone: string | null;
  company_address: string | null;
  company_website: string | null;
  logo_path: string | null;
  signature_path: string | null;
  images_updated_at: string | null;
  signatory_name: string | null;
  signatory_title: string | null;
  default_comp_label: 'Stipend' | 'Salary';
  default_working_days_hours: string | null;
  default_probation_months: number;
  default_notice_days: number;
  default_acceptance_days: number;
  wording: unknown;
  updated_at: string | null;
}

export const EMPTY_OFFER_SETTINGS: OfferLetterSettings = {
  company_email: null,
  company_phone: null,
  company_address: null,
  company_website: null,
  logo_path: null,
  signature_path: null,
  images_updated_at: null,
  signatory_name: null,
  signatory_title: null,
  default_comp_label: 'Stipend',
  default_working_days_hours: null,
  default_probation_months: 2,
  default_notice_days: 15,
  default_acceptance_days: 2,
  wording: {},
  updated_at: null,
};

export async function loadOfferSettings(adb: HDb): Promise<OfferLetterSettings> {
  const { data } = await adb.from('offer_letter_settings').select('*').eq('id', 1).maybeSingle();
  return { ...EMPTY_OFFER_SETTINGS, ...((data ?? {}) as Partial<OfferLetterSettings>) };
}

/** What the letter still needs before it can be sent. Plain names for the checklist. */
export function missingOfferItems(s: Pick<OfferLetterSettings, 'company_email' | 'company_phone' | 'company_address' | 'company_website' | 'logo_path' | 'signature_path' | 'signatory_name' | 'signatory_title'>, fields?: { signatory_name?: string; signatory_title?: string }): string[] {
  const out: string[] = [];
  if (!s.company_email?.trim()) out.push('Company email');
  if (!s.company_phone?.trim()) out.push('Company phone');
  if (!s.company_address?.trim()) out.push('Company address');
  if (!s.company_website?.trim()) out.push('Company website');
  if (!s.logo_path) out.push('Logo');
  if (!s.signature_path) out.push('Signature image');
  if (!(fields?.signatory_name || s.signatory_name)?.trim()) out.push('Signatory name');
  if (!(fields?.signatory_title || s.signatory_title)?.trim()) out.push('Signatory title');
  return out;
}

export async function loadBrandImage(adb: HDb, path: string | null): Promise<Buffer | null> {
  if (!path) return null;
  const dl = await adb.storage.from('hiring-offers').download(path);
  return dl.data ? Buffer.from(await dl.data.arrayBuffer()) : null;
}
