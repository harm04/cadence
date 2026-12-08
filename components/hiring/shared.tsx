'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { useToast } from '@/components/ui';
import type { ActionResult } from '@/lib/actions/result';
import { SENDER_BANNER } from '@/lib/hiring/senderGate';

/** Runs a server action, shows its error as a toast, and tracks "busy" so buttons cannot be double-clicked. */
export function useRun() {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  async function run<T>(fn: () => Promise<ActionResult<T>>, okMessage?: string, opts?: { undo?: { label: string; onClick: () => void } }): Promise<T | null> {
    if (busy) return null;
    setBusy(true);
    try {
      const r = await fn();
      if (!r.ok) {
        toast(r.error, { tone: 'error' });
        return null;
      }
      if (okMessage) toast(okMessage, opts?.undo ? { action: opts.undo, duration: 12_000 } : undefined);
      return r.data;
    } catch {
      toast('Something went wrong. Try again.', { tone: 'error' });
      return null;
    } finally {
      setBusy(false);
    }
  }
  return { run, busy };
}

export function SenderBanner({ ready, admin }: { ready: boolean; admin: boolean }) {
  if (ready) return null;
  return (
    <div className="hb-banner" role="status" data-testid="sender-banner">
      {admin ? (
        <>
          Hiring emails are off until a hiring sender is verified. <Link href="/hiring/settings">Open Hiring settings.</Link>
        </>
      ) : (
        <>{SENDER_BANNER.replace(' Open Hiring settings.', '')} Ask an Admin to finish the setup in Hiring settings.</>
      )}
    </div>
  );
}

export function Pill({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'ok' | 'warn' | 'bad' }) {
  return <span className={`hb-pill hb-pill-${tone}`}>{children}</span>;
}

export function HiringNav({ admin, current }: { admin: boolean; current: string }) {
  const items = [
    ['/hiring', 'Overview'],
    ['/hiring/candidates', 'Candidates'],
    ['/hiring/interviews', 'Interviews'],
    ...(admin ? ([['/hiring/import', 'Import'], ['/hiring/analytics', 'Analytics'], ['/hiring/settings', 'Settings']] as const) : ([['/hiring/analytics', 'Analytics']] as const)),
  ];
  return (
    <nav className="hb-nav" aria-label="Hiring">
      {items.map(([href, label]) => (
        <Link key={href} href={href} aria-current={current === href ? 'page' : undefined}>
          {label}
        </Link>
      ))}
    </nav>
  );
}

export { fmtDay, fmtWhen, daysSince } from './format';
