'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ToastProvider } from '@/components/ui/Toast';
import { ViewEnter } from './ViewEnter';
import { NotifyBanner } from './NotifyBanner';
import { PilotDrawer } from './PilotDrawer';
import { ShellProvider } from './ShellContext';
import { ShortcutsDialog } from './ShortcutsDialog';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
import { weeklyTabSlug, type ShellCounts, type ShellUser } from './types';

interface AppShellProps {
  user: ShellUser;
  counts: ShellCounts;
  todayLabel: string;
  children: ReactNode;
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

export function AppShell({ user, counts, todayLabel, children }: AppShellProps) {
  const router = useRouter();
  const searchRef = useRef<HTMLInputElement>(null);
  const [showKeys, setShowKeys] = useState(false);
  const admin = user.role === 'admin';

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      switch (e.key) {
        case '/':
          e.preventDefault();
          searchRef.current?.focus();
          break;
        case '?':
          setShowKeys(true);
          break;
        case 't':
        case 'T':
          if (admin) router.push('/today');
          break;
        case 'g':
        case 'G':
          router.push('/tracker');
          break;
        case 'w':
        case 'W':
          router.push(admin ? '/weekly' : `/weekly/${weeklyTabSlug(user.weeklyTab)}`);
          break;
        default:
          break;
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [admin, router, user.weeklyTab]);

  return (
    <ShellProvider user={user}>
      <ToastProvider>
        <div className="app">
          <TopBar ref={searchRef} counts={counts} todayLabel={todayLabel} />
          <div className="app-body">
            <Sidebar counts={counts} />
            <main className="content" id="content">
              <NotifyBanner />
              <ViewEnter>{children}</ViewEnter>
            </main>
          </div>
        </div>
        <PilotDrawer />
        <ShortcutsDialog open={showKeys} onClose={() => setShowKeys(false)} isAdmin={admin} />
      </ToastProvider>
    </ShellProvider>
  );
}
