import { adminOnlyPage, requireHiring } from '@/lib/hiring/access';
import { getSenderStatus } from '@/lib/actions/hiring/email';
import { PageHeader } from '@/components/shell/ShellContext';
import { HiringNav, SenderBanner } from '@/components/hiring/shared';
import { SenderSettings } from '@/components/hiring/SenderSettings';
import { TemplateEditor, type Tpl } from '@/components/hiring/TemplateEditor';
import { OfferLetterSettings } from '@/components/hiring/OfferLetterSettings';
import { GeneralSettings } from '@/components/hiring/GeneralSettings';
import { createAdminClient } from '@/lib/supabase/admin';
import { hdb } from '@/lib/hiring/db';
import { loadBrand } from '@/lib/hiring/brand';
import { loadOfferSettings } from '@/lib/hiring/offerSettings';
import { resolveWording } from '@/lib/hiring/offerWording';

export const metadata = { title: 'Hiring settings' };

export default async function HiringSettingsPage() {
  const { db, admin, senderOk } = await requireHiring();
  adminOnlyPage(admin);
  const adb = hdb(createAdminClient());
  const [sender, { data: tpls }, { data: st }, { data: deps }, os, brand] = await Promise.all([
    getSenderStatus(),
    db.from('email_templates').select('id, kind, name, subject, heading, body, button_label, button_link, system_key, description').order('name'),
    db.from('hiring_settings').select('company_name, retention_months, rejection_delay_hours, offer_validity_days').eq('id', 1).maybeSingle(),
    db.from('hiring_departments').select('id, name').order('name'),
    loadOfferSettings(adb),
    loadBrand(adb),
  ]);
  return (
    <>
      <PageHeader title="Hiring settings" subtitle="Sender, templates, offer letter and defaults" />
      <div className="grid gap-3">
        <HiringNav admin current="/hiring/settings" />
        <SenderBanner ready={senderOk} admin />
        {sender.ok && sender.data.detail ? <SenderSettings initial={sender.data} /> : <p className="err">Could not load the sender settings.</p>}
        <TemplateEditor templates={(tpls ?? []) as Tpl[]} brand={brand} senderOk={senderOk} />
        <OfferLetterSettings
          initial={{
            company_name: st?.company_name ?? '',
            company_email: os.company_email ?? '',
            company_phone: os.company_phone ?? '',
            company_address: os.company_address ?? '',
            company_website: os.company_website ?? '',
            signatory_name: os.signatory_name ?? '',
            signatory_title: os.signatory_title ?? '',
            default_comp_label: os.default_comp_label,
            default_working_days_hours: os.default_working_days_hours ?? '',
            default_probation_months: os.default_probation_months,
            default_notice_days: os.default_notice_days,
            default_acceptance_days: os.default_acceptance_days,
            has_logo: !!os.logo_path,
            has_signature: !!os.signature_path,
            images_updated_at: os.images_updated_at,
            wording: resolveWording(os.wording),
          }}
        />
        <GeneralSettings
          initial={{ retention_months: st?.retention_months ?? 12, rejection_delay_hours: st?.rejection_delay_hours ?? 24, offer_validity_days: st?.offer_validity_days ?? 7 }}
          departments={deps ?? []}
        />
      </div>
    </>
  );
}
