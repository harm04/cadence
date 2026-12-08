'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui';
import { setStages } from '@/lib/actions/hiring/openings';
import { useRun } from './shared';

export interface StageDraft {
  id?: string;
  name: string;
  kind: 'applied' | 'screen' | 'interview' | 'offer' | 'hired' | 'rejected';
  scorecard_template_id: string | null;
  sla_days: number | null;
}
const KINDS: StageDraft['kind'][] = ['applied', 'screen', 'interview', 'offer', 'hired', 'rejected'];
const KIND_LABEL: Record<StageDraft['kind'], string> = { applied: 'Applied', screen: 'Screen', interview: 'Interview round', offer: 'Offer', hired: 'Hired', rejected: 'Rejected' };

/** "Interview round N" for the smallest N not used by any stage name. */
export function nextRoundName(rows: Pick<StageDraft, 'name'>[]): string {
  const used = new Set(rows.map((r) => r.name.trim().toLowerCase()));
  let n = 1;
  while (used.has(`interview round ${n}`)) n += 1;
  return `Interview round ${n}`;
}

export function StagesEditor({ openingId, initial, templates }: { openingId: string; initial: StageDraft[]; templates: { id: string; name: string }[] }) {
  const router = useRouter();
  const { run, busy } = useRun();
  const [rows, setRows] = useState(initial);
  const patch = (i: number, p: Partial<StageDraft>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const move = (i: number, d: -1 | 1) =>
    setRows((r) => {
      const n = [...r];
      const j = i + d;
      if (j < 0 || j >= n.length) return r;
      [n[i], n[j]] = [n[j]!, n[i]!];
      return n;
    });
  return (
    <section className="card" aria-labelledby="se-h">
      <div className="card-head">
        <h2 id="se-h">Stages</h2>
      </div>
      <div className="card-body grid gap-2">
        {rows.map((s, i) => (
          <div key={s.id ?? `n${i}`} className="grid gap-2" style={{ gridTemplateColumns: '1.4fr 1fr 1.2fr 90px auto auto auto' }}>
            <input className="inp" aria-label={`Stage ${i + 1} name`} value={s.name} maxLength={60} onChange={(e) => patch(i, { name: e.target.value })} />
            <select className="inp" aria-label={`Stage ${i + 1} type`} value={s.kind} onChange={(e) => patch(i, { kind: e.target.value as StageDraft['kind'] })}>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
            <select className="inp" aria-label={`Stage ${i + 1} scorecard`} value={s.scorecard_template_id ?? ''} onChange={(e) => patch(i, { scorecard_template_id: e.target.value || null })}>
              <option value="">Default scorecard</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <input className="inp" aria-label={`Stage ${i + 1} days limit`} type="number" min={1} placeholder="Days" value={s.sla_days ?? ''} onChange={(e) => patch(i, { sla_days: e.target.value ? Number(e.target.value) : null })} />
            <Button size="sm" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${s.name} up`}>
              Up
            </Button>
            <Button size="sm" onClick={() => move(i, 1)} disabled={i === rows.length - 1} aria-label={`Move ${s.name} down`}>
              Down
            </Button>
            <Button size="sm" onClick={() => setRows((r) => r.filter((_, j) => j !== i))} aria-label={`Remove ${s.name}`}>
              Remove
            </Button>
          </div>
        ))}
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={rows.length >= 20}
            onClick={() =>
              setRows((r) => {
                // after the last interview round; with none yet, before the Offer stage (else before Hired)
                let at = -1;
                r.forEach((x, i) => {
                  if (x.kind === 'interview') at = i;
                });
                if (at < 0) at = r.findIndex((x) => x.kind === 'offer') - 1;
                if (at < -1 || (at === -1 && r.findIndex((x) => x.kind === 'offer') < 0)) at = Math.max(0, r.findIndex((x) => x.kind === 'hired') - 1);
                const n = [...r];
                n.splice(at + 1, 0, { name: nextRoundName(r), kind: 'interview', scorecard_template_id: null, sla_days: null });
                return n;
              })
            }
          >
            Add interview round
          </Button>
          <Button size="sm" disabled={rows.length >= 20} onClick={() => setRows((r) => [...r, { name: '', kind: 'screen', scorecard_template_id: null, sla_days: null }])}>
            Add stage
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={busy}
            onClick={async () => {
              const r = await run(() => setStages({ openingId, stages: rows }), 'Stages saved');
              if (r !== null) router.refresh();
            }}
          >
            Save stages
          </Button>
        </div>
        <p className="muted small m-0">Each interview round has its own scorecard. Hired and Rejected stages stay. A stage with candidates or interviews in it cannot be removed.</p>
      </div>
    </section>
  );
}
