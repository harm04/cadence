import { redirect } from 'next/navigation';
import { requireCan } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

/** /clients opens the newest client (top of the Tracker). */
export default async function ClientsIndex() {
  await requireCan('clients.view');
  const supabase = await createClient();
  const { data } = await supabase.from('clients').select('client_code').is('archived_at', null).order('sort_order').limit(1).maybeSingle();
  if (data) redirect(`/clients/${data.client_code}`);
  return <div className="empty">No clients yet. Add the first client in Manage.</div>;
}
