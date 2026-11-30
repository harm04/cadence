import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

/** /chat opens #general (or the first channel this user belongs to). */
export default async function ChatIndex() {
  await requireStaff();
  const supabase = await createClient();
  const { data } = await supabase.from('chat_channels').select('id, name').eq('is_dm', false).order('created_at').limit(10);
  const channel = data?.find((c) => c.name === 'general') ?? data?.[0];
  if (channel) redirect(`/chat/${channel.id}`);
  return <div className="empty">You are not in any channel yet. Ask an Admin to add you to #general, or open a direct message.</div>;
}
