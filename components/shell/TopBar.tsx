'use client';

import { usePathname } from 'next/navigation';
import { forwardRef } from 'react';
import { MessageCircle } from 'lucide-react';
import { headerFor, isViewOnlyPath } from '@/lib/nav';
import { ViewOnlyBadge } from '@/components/ui/ViewOnlyBadge';
import { LiveIndicator } from './LiveIndicator';
import { SearchBox } from './SearchBox';
import { useShell } from './ShellContext';
import type { ShellCounts } from './types';

interface TopBarProps {
  counts: ShellCounts;
  todayLabel: string;
}

/**
 * Top bar (spec 1): brand, page title and subtitle, search, exactly one
 * Pilot button, LIVE indicator.
 */
export const TopBar = forwardRef<HTMLInputElement, TopBarProps>(function TopBar({ counts, todayLabel }, searchRef) {
  const pathname = usePathname();
  const { user, actor, header, pilotOpen, setPilotOpen } = useShell();
  const base = headerFor({
    pathname,
    isAdmin: user.role === 'admin',
    myShortName: user.shortName,
    clientCount: counts.clients,
    taskCount: counts.tasks,
    todayLabel,
  });
  const title = header?.title ?? base.title;
  const subtitle = header?.subtitle ?? base.subtitle;
  const viewOnly = isViewOnlyPath(actor, pathname);

  return (
    <header className="top">
      <div className="brand">
        <div className="brand-name">CADENCE</div>
        <div className="brand-tag">BY PIXELIZT</div>
      </div>
      <div className="head-text">
        <h1 className="head-title">
          {title}
          {viewOnly ? <ViewOnlyBadge /> : null}
        </h1>
        <p className="head-sub">{subtitle}</p>
      </div>
      <SearchBox ref={searchRef} />
      <button type="button" className="pilot-btn" aria-expanded={pilotOpen} aria-haspopup="dialog" onClick={() => setPilotOpen(!pilotOpen)}>
        <MessageCircle strokeWidth={2} aria-hidden="true" />
        Pilot
      </button>
      <LiveIndicator />
    </header>
  );
});
