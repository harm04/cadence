'use client';

import { useEffect, useRef } from 'react';

/**
 * Runs reload() on mount and every time the page is shown again: back/forward
 * restore (pageshow persisted, popstate) and the tab becoming visible. Keeps
 * views that copy server props into state from showing a restored old payload.
 */
export function useFreshOnShow(reload: () => void | Promise<void>, opts: { onMount?: boolean } = {}): void {
  const onMount = opts.onMount ?? true;
  const ref = useRef(reload);
  ref.current = reload;
  useEffect(() => {
    const run = () => void ref.current();
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) run();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') run();
    };
    if (onMount) run();
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('popstate', run);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('popstate', run);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [onMount]);
}
