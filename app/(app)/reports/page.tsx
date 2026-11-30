import { can } from '@/lib/auth/permissions';
import { requireCan } from '@/lib/auth/session';
import { messagesOverviewSchema } from '@/lib/reports/schema';
import { createClient } from '@/lib/supabase/server';
import { ReportsView, type ReportRow } from '@/components/reports/ReportsView';

export const metadata = { title: 'Client reports' };

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; client?: string; upload?: string; hl?: string }>;
}) {
  const user = await requireCan('reports.view');
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: week } = await supabase.rpc('week_start_ist', {});
  const weekStart = String(week);
  const [{ data: reports, error }, { data: clients }, { data: overview }, { data: today }] = await Promise.all([
    supabase
      .from('client_reports')
      .select(
        'id, client_id, month_label, month_date, report_type, file_url, storage_path, file_name, status, hidden_from_client, uploaded_at',
      )
      .order('month_date', { ascending: false })
      .order('uploaded_at', { ascending: false }),
    supabase.from('clients').select('id, client_code, name').is('archived_at', null).order('sort_order'),
    supabase.rpc('weekly_messages_overview', { p_week_start: weekStart }),
    supabase.rpc('today_ist', {}),
  ]);
  if (error) throw new Error(`Could not load reports: ${error.message}`);
  const byId = new Map((clients ?? []).map((c) => [c.id, c]));
  const rows: ReportRow[] = (reports ?? []).map((r) => ({
    id: r.id,
    clientId: r.client_id,
    clientName: byId.get(r.client_id)?.name ?? '',
    clientCode: byId.get(r.client_id)?.client_code ?? '',
    month: r.month_label,
    monthKey: r.month_date.slice(0, 7),
    type: r.report_type,
    uploaded: r.uploaded_at,
    status: r.status,
    fileName: r.file_name,
    driveUrl: r.file_url,
    hasFile: Boolean(r.storage_path),
    hidden: r.hidden_from_client,
  }));
  const list = (clients ?? []).map((c) => ({ id: c.id, code: c.client_code, name: c.name }));
  return (
    <ReportsView
      initialTab={sp.tab === 'weekly' ? 'weekly' : 'monthly'}
      initialClient={list.find((c) => c.code === sp.client)?.id ?? list[0]?.id ?? null}
      uploadFor={list.find((c) => c.code === sp.upload)?.id ?? null}
      highlightId={sp.hl && /^[0-9a-f-]{36}$/i.test(sp.hl) ? sp.hl : null}
      editor={can(user, 'reports.manage')}
      reports={rows}
      clients={list}
      overview={messagesOverviewSchema.parse(overview ?? [])}
      weekStart={weekStart}
      today={String(today)}
    />
  );
}
