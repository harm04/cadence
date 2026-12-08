'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useRef } from 'react';
import { useFormStatus } from 'react-dom';
import { LogOut } from 'lucide-react';
import { ActiveMark } from '@/components/ui/ActiveMark';
import { signOutAction } from '@/lib/actions/auth';
import { roleLabel } from '@/lib/auth/permissions';
import { isActive, navFor } from '@/lib/nav';
import { Avatar } from '@/components/ui/Avatar';
import { IconButton } from '@/components/ui/IconButton';
import { NavIcon } from './NavIcon';
import { useShell } from './ShellContext';
import { UnreadBadge } from './UnreadBadge';
import { weeklyTabSlug, type ShellCounts } from './types';

export function Sidebar({ counts }: { counts: ShellCounts }) {
  const pathname = usePathname();
  const { user, actor } = useShell();
  const admin = user.role === 'admin';
  const sections = navFor(actor, { hiring: user.hiringAccess });
  const navRef = useRef<HTMLElement>(null);

  return (
    <aside className="side" aria-label="Main">
      <nav ref={navRef}>
        {sections.map((section) => (
          <div key={section.title}>
            <div className="sect">{section.title}</div>
            {section.items.map((item) => {
              const href = item.key === 'weekly' && !admin ? `/weekly/${weeklyTabSlug(user.weeklyTab)}` : item.href;
              const current = isActive(item, pathname);
              return (
                <Link key={item.key} href={href} prefetch={false} className="nav" aria-current={current ? 'page' : undefined}>
                  <NavIcon name={item.key} />
                  {!admin && item.memberLabel ? item.memberLabel : item.label}
                  <span className="cnt">
                    {item.key === 'tracker' ? counts.clients : null}
                    {item.key === 'chat' ? <UnreadBadge userId={user.id} initial={counts.unread} sound={user.chatSound} /> : null}
                  </span>
                </Link>
              );
            })}
          </div>
        ))}
        <ActiveMark rootRef={navRef} selector='[aria-current="page"]' watch={pathname} axis="y" inset={7} className="nav-mark" />
      </nav>
      <div className="me">
        <Avatar name={user.shortName} color={user.avatarColor} />
        <div className="me-txt">
          <div className="nm" title={user.name}>
            {user.name}
          </div>
          <div className="rl">{roleLabel(actor, user.function)}</div>
        </div>
        <form action={signOutAction} className="me-out">
          <SignOutButton />
        </form>
      </div>
    </aside>
  );
}

/** Fixed-size sign-out control: it never moves, and it says when it is working (QA item 19). */
function SignOutButton() {
  const { pending } = useFormStatus();
  return (
    <IconButton
      type="submit"
      label={pending ? 'Signing out' : 'Sign out'}
      tooltipSide="left"
      disabled={pending}
      aria-busy={pending || undefined}
      icon={<LogOut aria-hidden="true" />}
    />
  );
}
