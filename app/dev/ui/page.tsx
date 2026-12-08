import { notFound } from 'next/navigation';
import { AppShell } from '@/components/shell/AppShell';
import type { ShellUser } from '@/components/shell/types';
import { Gallery } from './Gallery';

export const metadata = { title: 'UI check' };

/**
 * Design check page: every UI primitive in every state inside the real app
 * shell, for side by side comparison with pixelizt_v101_screens_v4.html.
 * Open in development, or in production only when ENABLE_DEV_UI=true
 * (and then only for signed-in staff, see middleware.ts).
 * The names and counts below are preview values for this page only.
 */
export default async function DevUiPage({ searchParams }: { searchParams: Promise<{ role?: string }> }) {
  const { role } = await searchParams; // read first so the page renders per request
  if (process.env.NODE_ENV === 'production' && process.env.ENABLE_DEV_UI !== 'true') notFound();
  const member = role === 'member';
  const user: ShellUser = member
    ? {
        id: 'preview-member',
        name: 'Team Member 5',
        shortName: 'Member 5',
        weeklyTab: 'Member 5',
        role: 'member',
        function: 'Off-page',
        avatarColor: '#137333',
        isLead: false,
        canEditWeeklyLinks: false,
        assignedClientIds: [],
        chatSound: true,
        hiringAccess: false,
      }
    : {
        id: 'preview-admin',
        name: 'Admin User',
        shortName: 'Admin',
        weeklyTab: 'Admin',
        role: 'admin',
        function: 'PM',
        avatarColor: '#5B2EFF',
        isLead: false,
        canEditWeeklyLinks: true,
        assignedClientIds: [],
        chatSound: true,
        hiringAccess: true,
      };
  return (
    <AppShell user={user} counts={{ clients: 29, tasks: 309, unread: 3 }} todayLabel="29 Nov 2026">
      <Gallery member={member} />
    </AppShell>
  );
}
