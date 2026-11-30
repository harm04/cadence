'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';

/** How long to keep an exiting surface mounted. Zero when the user prefers reduced motion. */
export function motionWait(ms: number): number {
  if (typeof window === 'undefined') return ms;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms;
}

/**
 * Keeps a panel mounted through its exit animation.
 * Opening mounts in the same render so focus can move into the dialog before paint.
 */
export function usePresence(open: boolean, ms = 180): { mounted: boolean; state: 'open' | 'closed' } {
  const [mounted, setMounted] = useState(open);

  if (open && !mounted) setMounted(true);

  useEffect(() => {
    if (open) return;
    const t = window.setTimeout(() => setMounted(false), motionWait(ms));
    return () => window.clearTimeout(t);
  }, [open, ms]);

  return { mounted: open || mounted, state: open ? 'open' : 'closed' };
}

const noop = () => () => {};

/** True after hydration in the browser, false during server render. Safe for portals. */
export function useIsClient(): boolean {
  return useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
}
