'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui';
import { closeOpening, createOpening, updateOpening } from '@/lib/actions/hiring/openings';
import { useRun } from './shared';

export interface OpeningValues {
  title: string;
  department_id: string | null;
  location: string;
  employment_type: 'Full-time' | 'Part-time' | 'Intern' | 'Contract' | null;
  hiring_manager_id: string | null;
  headcount: number;
  status: 'Draft' | 'Open' | 'On hold' | 'Closed';
  description: string;
  salary_min: number | null;
  salary_max: number | null;
  interviewer_ids: string[];
  coordinator_ids: string[];
}
export const EMPTY_OPENING: OpeningValues = {
  title: '',
  department_id: null,
  location: '',
  employment_type: 'Full-time',
  hiring_manager_id: null,
  headcount: 1,
  status: 'Open',
  description: '',
  salary_min: null,
  salary_max: null,
  interviewer_ids: [],
  coordinator_ids: [],
};

export function OpeningForm({ id, initial, departments, people }: { id?: string; initial: OpeningValues; departments: { id: string; name: string }[]; people: { id: string; name: string }[] }) {
  const router = useRouter();
  const { run, busy } = useRun();
  const [v, setV] = useState(initial);
  const set = <K extends keyof OpeningValues>(k: K, val: OpeningValues[K]) => setV((p) => ({ ...p, [k]: val }));
  const toggle = (k: 'interviewer_ids' | 'coordinator_ids', uid: string) => set(k, v[k].includes(uid) ? v[k].filter((x) => x !== uid) : [...v[k], uid]);

  async function save() {
    const body = { ...v, location: v.location || null, description: v.description || null };
    if (id) {
      const r = await run(() => updateOpening(id, body), 'Opening saved');
      if (r !== null) router.refresh();
    } else {
      const r = await run(() => createOpening(body), 'Opening created');
      if (r) router.push(`/hiring/openings/${r.id}`);
    }
  }

  return (
    <form
      className="card"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="card-head">
        <h2>{id ? 'Edit opening' : 'New opening'}</h2>
      </div>
      <div className="card-body grid gap-3">
        <label className="fl">
          Title
          <input className="inp" name="title" value={v.title} maxLength={120} onChange={(e) => set('title', e.target.value)} />
        </label>
        <div className="hb-grid2">
          <label className="fl">
            Department
            <select className="inp" value={v.department_id ?? ''} onChange={(e) => set('department_id', e.target.value || null)}>
              <option value="">None</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label className="fl">
            Location
            <input className="inp" value={v.location} maxLength={120} onChange={(e) => set('location', e.target.value)} />
          </label>
          <label className="fl">
            Type
            <select className="inp" value={v.employment_type ?? ''} onChange={(e) => set('employment_type', (e.target.value || null) as OpeningValues['employment_type'])}>
              {['Full-time', 'Part-time', 'Intern', 'Contract'].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label className="fl">
            Hiring manager
            <select className="inp" value={v.hiring_manager_id ?? ''} onChange={(e) => set('hiring_manager_id', e.target.value || null)}>
              <option value="">Admins only</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="fl">
            Headcount
            <input className="inp" type="number" min={1} value={v.headcount} onChange={(e) => set('headcount', Math.max(1, Number(e.target.value) || 1))} />
          </label>
          <label className="fl">
            Status
            <select className="inp" value={v.status} onChange={(e) => set('status', e.target.value as OpeningValues['status'])}>
              {['Draft', 'Open', 'On hold', 'Closed'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="fl">
            Salary range minimum (INR per year)
            <input className="inp" type="number" min={0} value={v.salary_min ?? ''} onChange={(e) => set('salary_min', e.target.value ? Number(e.target.value) : null)} />
          </label>
          <label className="fl">
            Salary range maximum
            <input className="inp" type="number" min={0} value={v.salary_max ?? ''} onChange={(e) => set('salary_max', e.target.value ? Number(e.target.value) : null)} />
          </label>
        </div>
        <label className="fl">
          Description
          <textarea className="ta" rows={5} maxLength={8000} value={v.description} onChange={(e) => set('description', e.target.value)} />
        </label>
        <div className="hb-grid2">
          <fieldset className="fl">
            <legend>Interviewers</legend>
            <div className="grid gap-1">
              {people.map((p) => (
                <label key={p.id} className="flex items-center gap-2">
                  <input type="checkbox" checked={v.interviewer_ids.includes(p.id)} onChange={() => toggle('interviewer_ids', p.id)} /> {p.name}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="fl">
            <legend>Coordinators (schedule and email)</legend>
            <div className="grid gap-1">
              {people.map((p) => (
                <label key={p.id} className="flex items-center gap-2">
                  <input type="checkbox" checked={v.coordinator_ids.includes(p.id)} onChange={() => toggle('coordinator_ids', p.id)} /> {p.name}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        <div className="flex gap-2">
          <Button type="submit" variant="primary" disabled={busy}>
            {id ? 'Save opening' : 'Create opening'}
          </Button>
          {id ? (
            <Button
              disabled={busy}
              onClick={async () => {
                const r = await run(() => closeOpening(id, v.status !== 'Closed'), v.status === 'Closed' ? 'Opening reopened' : 'Opening closed');
                if (r !== null) router.refresh();
              }}
            >
              {v.status === 'Closed' ? 'Reopen' : 'Close opening'}
            </Button>
          ) : null}
        </div>
      </div>
    </form>
  );
}
