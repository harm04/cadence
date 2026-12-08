import { adminOnlyPage, requireHiring } from '@/lib/hiring/access';
import { getSenderStatus } from '@/lib/actions/hiring/email';
import { PageHeader } from '@/components/shell/ShellContext';
import { HiringNav, SenderBanner } from '@/components/hiring/shared';
import { SenderSettings } from '@/components/hiring/SenderSettings';
import { TemplateEditor, type Tpl } from '@/components/hiring/TemplateEditor';
import { GeneralSettings } from '@/components/hiring/GeneralSettings';

export const metadata = { title: 'Hiring settings' };

export default async function HiringSettingsPage() {
  const { db, admin, senderOk } = await requireHiring();
  adminOnlyPage(admin);
  const [sender, { data: tpls }, { data: st }, { data: deps }] = await Promise.all([
    getSenderStatus(),
    db.from('email_templates').select('id, kind, name, subject, body').order('kind').order('name'),
    db.from('hiring_settings').select('company_name, retention_months, rejection_delay_hours, offer_validity_days, offer_template').eq('id', 1).maybeSingle(),
    db.from('hiring_departments').select('id, name').order('name'),
  ]);
  return (
    <>
      <PageHeader title="Hiring settings" subtitle="Sender, templates and defaults" />
      <div className="grid gap-3">
        <HiringNav admin current="/hiring/settings" />
        <SenderBanner ready={senderOk} admin />
        {sender.ok && sender.data.detail ? <SenderSettings initial={sender.data} /> : <p className="err">Could not load the sender settings.</p>}
        <TemplateEditor templates={(tpls ?? []) as Tpl[]} />
        <GeneralSettings
          initial={{ company_name: st?.company_name ?? '', retention_months: st?.retention_months ?? 12, rejection_delay_hours: st?.rejection_delay_hours ?? 24, offer_validity_days: st?.offer_validity_days ?? 7, offer_template: st?.offer_template ?? '' }}
          departments={deps ?? []}
        />
      </div>
    </>
  );
}
