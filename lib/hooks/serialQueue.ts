import type { ActionResult } from '@/lib/actions/result';

export type MutationOutcome<T> = { kind: 'ok'; data: T } | { kind: 'error'; error: string; fieldErrors?: Record<string, string> } | { kind: 'superseded' };

interface Job {
  fn: () => Promise<ActionResult<unknown>>;
  resolve: (o: MutationOutcome<unknown>) => void;
}

interface Queue {
  running: boolean;
  next: Job | null;
}

/**
 * Runs mutations one at a time per key (for example "member:<id>:isAdmin").
 * A newer call for the same key replaces any call still waiting, and only the
 * last call reports its result, so two quick edits can never land out of
 * order and a stale response never overwrites a newer choice (QA item 5).
 */
export class SerialQueue {
  private queues = new Map<string, Queue>();
  private pendingKeys = new Set<string>();

  run<T>(key: string, fn: () => Promise<ActionResult<T>>): Promise<MutationOutcome<T>> {
    let queue = this.queues.get(key);
    if (!queue) {
      queue = { running: false, next: null };
      this.queues.set(key, queue);
    }
    const q = queue;
    this.pendingKeys.add(key);

    const start = async (job: Job) => {
      q.running = true;
      let res: ActionResult<unknown>;
      try {
        res = await job.fn();
      } catch {
        res = { ok: false, error: 'Could not reach the server. Check your connection and try again.' };
      }
      q.running = false;
      const next = q.next;
      if (next) {
        q.next = null;
        job.resolve({ kind: 'superseded' });
        void start(next);
        return;
      }
      this.pendingKeys.delete(key);
      job.resolve(res.ok ? { kind: 'ok', data: res.data } : { kind: 'error', error: res.error, fieldErrors: res.fieldErrors });
    };

    return new Promise<MutationOutcome<T>>((resolve) => {
      const job: Job = { fn: fn as () => Promise<ActionResult<unknown>>, resolve: resolve as (o: MutationOutcome<unknown>) => void };
      if (q.running) {
        q.next?.resolve({ kind: 'superseded' });
        q.next = job;
        return;
      }
      void start(job);
    });
  }

  /** True while any mutation whose key starts with the prefix is running or waiting. */
  isPending(prefix: string): boolean {
    for (const k of this.pendingKeys) if (k.startsWith(prefix)) return true;
    return false;
  }
}
