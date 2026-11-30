'use client';

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Actor } from '@/lib/auth/permissions';
import type { ShellUser } from './types';

interface HeaderOverride {
  title?: string;
  subtitle?: string;
}

interface ShellState {
  user: ShellUser;
  actor: Actor;
  pilotOpen: boolean;
  setPilotOpen: (open: boolean) => void;
  /** True while a task drawer is open, so Pilot sits to its left. */
  taskDrawerOpen: boolean;
  setTaskDrawerOpen: (open: boolean) => void;
  header: HeaderOverride | null;
  setHeader: (h: HeaderOverride | null) => void;
}

const ShellContext = createContext<ShellState | null>(null);

export function ShellProvider({ user, children }: { user: ShellUser; children: ReactNode }) {
  const [pilotOpen, setPilotOpen] = useState(false);
  const [taskDrawerOpen, setTaskDrawerOpen] = useState(false);
  const [header, setHeader] = useState<HeaderOverride | null>(null);
  const actor = useMemo<Actor>(
    () => ({
      id: user.id,
      role: user.role,
      isLead: user.isLead,
      canEditWeeklyLinks: user.canEditWeeklyLinks,
      isActive: true,
      assignedClientIds: new Set(user.assignedClientIds),
    }),
    [user],
  );
  const value = useMemo(
    () => ({ user, actor, pilotOpen, setPilotOpen, taskDrawerOpen, setTaskDrawerOpen, header, setHeader }),
    [user, actor, pilotOpen, taskDrawerOpen, header],
  );
  return <ShellContext.Provider value={value}>{children}</ShellContext.Provider>;
}

export function useShell(): ShellState {
  const ctx = useContext(ShellContext);
  if (!ctx) throw new Error('useShell must be used inside the app layout.');
  return ctx;
}

/**
 * Pages with a dynamic title or subtitle (for example Client 360 or a weekly tab)
 * render this to replace the default text in the top bar.
 */
export function PageHeader({ title, subtitle }: HeaderOverride) {
  const { setHeader } = useShell();
  useEffect(() => {
    setHeader({ title, subtitle });
    return () => setHeader(null);
  }, [title, subtitle, setHeader]);
  return null;
}
