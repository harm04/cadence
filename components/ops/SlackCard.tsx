'use client';

import { useState } from 'react';
import { Toggle } from '@/components/ui/Toggle';
import { useToast } from '@/components/ui/Toast';
import { setSlackNotifications } from '@/lib/actions/slack';
import type { SlackSettings } from '@/lib/ops/slack';

const ROWS = [
  { key: 'dueReminder', label: 'Due tomorrow reminder', when: 'Nightly sync, daily 6:00 PM IST' },
  { key: 'carryOver', label: 'Week-end carry over', when: '8:00 PM IST on the 7th, 14th, 21st and last day' },
  { key: 'health', label: 'Proof link health', when: 'Daily 7:00 PM IST' },
] as const;

/** Slack notifications switches (Admin). Each change saves at once and reverts on failure. */
export function SlackCard({ initial }: { initial: SlackSettings }) {
  const { toast } = useToast();
  const [s, setS] = useState(initial);
  const [busy, setBusy] = useState(false);

  async function change(patch: Partial<SlackSettings>, message: string) {
    const prev = s;
    setS({ ...s, ...patch });
    setBusy(true);
    const res = await setSlackNotifications({ master: patch.enabled, dueReminder: patch.dueReminder, carryOver: patch.carryOver, health: patch.health });
    setBusy(false);
    if (!res.ok) {
      setS(prev);
      toast(res.error, { tone: 'error', duration: 7000 });
      return;
    }
    setS(res.data);
    toast(message);
  }

  return (
    <section className="card" data-testid="slack-card">
      <div className="card-head">
        <span>Slack notifications</span>
      </div>
      <div className="card-body">
        <div className="jrow">
          <div className="flex-1">
            <div className="jt1">Slack notifications</div>
            <p className="jt2">When off, Cadence won&apos;t post any messages to Slack.</p>
          </div>
          <span className="small muted" data-testid="slack-state">{s.enabled ? 'On' : 'Off'}</span>
          <Toggle checked={s.enabled} disabled={busy} label="Slack notifications" onChange={(v) => void change({ enabled: v }, v ? 'Slack notifications turned on' : 'Slack notifications turned off')} />
        </div>
        {ROWS.map((r) => (
          <div className="jrow" key={r.key} style={{ paddingLeft: 20 }}>
            <div className="flex-1">
              <div className="jt1">{r.label}</div>
              <p className="jt2">{r.when}</p>
            </div>
            <Toggle
              checked={s[r.key]}
              disabled={busy || !s.enabled}
              label={r.label}
              onChange={(v) => void change({ [r.key]: v } as Partial<SlackSettings>, `${r.label} turned ${v ? 'on' : 'off'}`)}
            />
          </div>
        ))}
      </div>
    </section>
  );
}
