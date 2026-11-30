'use client';

import { usePathname } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';

/** Replays a short rise when the route changes. Data refreshes keep the same path, so they do not replay. */
export function ViewEnter({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  useEffect(() => {
    document.getElementById('content')?.scrollTo({ top: 0, left: 0 });
  }, [pathname]);
  return (
    <div key={pathname} className="view-enter">
      {children}
    </div>
  );
}
