'use client';

import { useCallback, useMemo, useRef } from 'react';
import type { ActionResult } from '@/lib/actions/result';
import { SerialQueue, type MutationOutcome } from './serialQueue';

export type { MutationOutcome } from './serialQueue';

/** One SerialQueue per component (see serialQueue.ts). The returned object is stable. */
export function useSerialMutations() {
  const queue = useRef<SerialQueue | null>(null);
  if (!queue.current) queue.current = new SerialQueue();
  const run = useCallback(<T,>(key: string, fn: () => Promise<ActionResult<T>>): Promise<MutationOutcome<T>> => queue.current!.run(key, fn), []);
  const isPending = useCallback((prefix: string) => queue.current!.isPending(prefix), []);
  return useMemo(() => ({ run, isPending }), [run, isPending]);
}
