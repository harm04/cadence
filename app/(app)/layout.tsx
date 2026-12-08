import type { ReactNode } from 'react';
import { requireStaff } from '@/lib/auth/session';
import { formatDay, todayIst } from '@/lib/domain/dates';
import { createClient } from '@/lib/supabase/server';
import { AppShell } from '@/components/shell/AppShell';
import type { ShellUser } from '@/components/shell/types';

/** Always rendered per request: it depends on who is signed in. */
export const dynamic = 'force-dynamic';

/** Staff layout: top bar, sidebar, Pilot drawer. Every number shown here comes from the database. */
export default async function StaffLayout({ children }: { children: ReactNode }) {
  const supabase = await createClient();
  // The session check and the shell counts run together (RLS guards the counts).
  const [user, clients, tasks, unread, hiring] = await Promise.all([
    requireStaff(),
    supabase.from('clients').select('id', { count: 'exact', head: true }).is('archived_at', null),
    supabase.from('tasks_master').select('id', { count: 'exact', head: true }).is('archived_at', null),
    supabase.rpc('my_unread_count'),
    supabase.rpc('has_hiring_access'),
  ]);

  const shellUser: ShellUser = {
    id: user.id,
    name: user.name,
    shortName: user.shortName,
    weeklyTab: user.weeklyTab,
    role: user.role,
    function: user.function,
    avatarColor: user.avatarColor,
    isLead: user.isLead,
    canEditWeeklyLinks: user.canEditWeeklyLinks,
    assignedClientIds: [...user.assignedClientIds],
    chatSound: user.chatSound,
    hiringAccess: user.role === 'admin' || hiring.data === true,
  };

  return (
    <AppShell
      user={shellUser}
      counts={{ clients: clients.count ?? 0, tasks: tasks.count ?? 0, unread: typeof unread.data === 'number' ? unread.data : 0 }}
      todayLabel={formatDay(todayIst())}
    >
      {children}
    </AppShell>
  );
}
