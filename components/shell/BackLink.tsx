'use client';

import { useRouter } from 'next/navigation';

/** "Go back" that returns to the previous page, or the Tracker when there is none. */
export function BackLink() {
  const router = useRouter();
  return (
    <button
      type="button"
      className="btn"
      onClick={() => {
        if (window.history.length > 1) router.back();
        else router.push('/tracker');
      }}
    >
      Go back
    </button>
  );
}
