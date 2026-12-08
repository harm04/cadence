import 'server-only';
import { getServerEnv } from '@/lib/env.server';
import type { HDb } from '@/lib/hiring/db';
import type { EmailBrand } from '@/lib/hiring/emailHtml';

/** Company name, address and website for the email header and footer. The logo is served from a public route on this app. */
export async function loadBrand(adb: HDb): Promise<EmailBrand> {
  const { data: st } = await adb.from('hiring_settings').select('company_name').eq('id', 1).maybeSingle();
  const { data: ol } = await adb.from('offer_letter_settings').select('company_address, company_website, logo_path, images_updated_at, updated_at').eq('id', 1).maybeSingle();
  const o = ol as { company_address: string | null; company_website: string | null; logo_path: string | null; images_updated_at: string | null; updated_at: string } | null;
  let base = '';
  try {
    base = getServerEnv().APP_URL.replace(/\/$/, '');
  } catch {
    base = '';
  }
  const v = o?.images_updated_at ? new Date(o.images_updated_at).getTime() : 0;
  return {
    companyName: (st as { company_name: string } | null)?.company_name || 'Our company',
    logoUrl: o?.logo_path && base ? `${base}/api/hiring/brand/logo?v=${v}` : null,
    address: o?.company_address?.trim() || null,
    website: o?.company_website?.trim() || null,
  };
}
