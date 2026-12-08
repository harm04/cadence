'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui';
import { addDepartment, saveHiringSettings } from '@/lib/actions/hiring/settings';
import { useRun } from './shared';

export interface GeneralValues {
  company_name: string;
  retention_months: number;
  rejection_delay_hours: number;
  offer_validity_days: number;
  offer_template: string;
}

export function GeneralSettings({ initial, departments }: { initial: GeneralValues; departments: { id: string; name: string }[] }) {
  const router = useRouter();
  const { run, busy } = useRun();
  const [v, setV] = useState(initial);
  const [dep, setDep] = useState('');
  const num = (k: 'retention_months' | 'rejection_delay_hours' | 'offer_validity_days', min: number) => (e: React.ChangeEvent<HTMLInputElement>) => setV((p) => ({ ...p, [k]: Math.max(min, Number(e.target.value) || min) }));
  return (
    <section className="card" aria-labelledby="gs-h">
      <div className="card-head">
        <h2 id="gs-h">Hiring defaults</h2>
      </div>
      <form
        className="card-body grid gap-3"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await run(() => saveHiringSettings(v), 'Settings saved');
          if (r !== null) router.refresh();
        }}
      >
        <div className="hb-grid2">
          <label className="fl">
            Company name (used in emails and offers)
            <input className="inp" value={v.company_name} maxLength={120} onChange={(e) => setV({ ...v, company_name: e.target.value })} />
          </label>
          <label className="fl">
            Keep rejected candidates for (months)
            <input className="inp" type="number" min={1} max={120} value={v.retention_months} onChange={num('retention_months', 1)} />
          </label>
          <label className="fl">
            Hold rejection emails for (hours, 0 sends right away)
            <input className="inp" type="number" min={0} max={168} value={v.rejection_delay_hours} onChange={num('rejection_delay_hours', 0)} />
          </label>
          <label className="fl">
            Offers stay valid for (days)
            <input className="inp" type="number" min={1} max={60} value={v.offer_validity_days} onChange={num('offer_validity_days', 1)} />
          </label>
        </div>
        <label className="fl">
          Offer letter template
          <textarea className="ta" rows={12} value={v.offer_template} onChange={(e) => setV({ ...v, offer_template: e.target.value })} />
          <span className="muted small">Fields: {'{{candidate_name}} {{company_name}} {{sender_name}} {{job_title}} {{ctc}} {{joining_date}} {{location}} {{reporting_to}} {{probation}} {{expiry_date}}'}</span>
        </label>
        <div>
          <Button type="submit" variant="primary" disabled={busy}>
            Save defaults
          </Button>
        </div>
      </form>
      <div className="card-body grid gap-2" style={{ borderTop: '1px solid var(--line, #e2e5ec)' }}>
        <strong>Departments</strong>
        <div className="muted">{departments.map((d) => d.name).join(', ') || 'None yet.'}</div>
        <div className="flex gap-2">
          <input className="inp" aria-label="New department" value={dep} maxLength={80} onChange={(e) => setDep(e.target.value)} style={{ maxWidth: 260 }} />
          <Button
            size="sm"
            disabled={busy || !dep.trim()}
            onClick={async () => {
              const r = await run(() => addDepartment(dep), 'Department added');
              if (r) {
                setDep('');
                router.refresh();
              }
            }}
          >
            Add department
          </Button>
        </div>
      </div>
    </section>
  );
}
