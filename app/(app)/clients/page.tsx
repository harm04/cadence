import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireCan } from '@/lib/auth/session';
import { LAST_CLIENT_COOKIE, pickClient } from '@/lib/lastClient';
import { createClient } from '@/lib/supabase/server';

/** /clients opens the client you last worked on (QA item 16), else the first client. */
export default async function ClientsIndex() {
  await requireCan('clients.view');
  const supabase = await createClient();
  const [{ data }, jar] = await Promise.all([
    supabase.from('clients').select('client_code').is('archived_at', null).order('sort_order'),
    cookies(),
  ]);
  const list = (data ?? []).map((c) => ({ code: c.client_code }));
  const hit = pickClient(list, jar.get(LAST_CLIENT_COOKIE)?.value);
  if (hit) redirect(`/clients/${hit.code}`);
  return <div className="empty">No clients yet. Add the first client in Manage.</div>;
}
