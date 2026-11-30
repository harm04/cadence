import { redirect } from 'next/navigation';
import { getCurrentStaff } from '@/lib/auth/session';

/** Always rendered per request: it depends on who is signed in. */
export const dynamic = 'force-dynamic';

/** Admins start on Today, everyone else on the Tracker. */
export default async function Home() {
  const user = await getCurrentStaff();
  if (!user) redirect('/sign-in');
  redirect(user.role === 'admin' ? '/today' : '/tracker');
}
