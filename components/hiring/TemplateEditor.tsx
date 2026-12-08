'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui';
import { deleteEmailTemplate, saveEmailTemplate } from '@/lib/actions/hiring/settings';
import { renderEmail } from '@/lib/actions/hiring/email';
import { MERGE_FIELDS } from '@/lib/hiring/mergeFields';
import { useRun } from './shared';

export interface Tpl {
  id?: string;
  kind: 'interview_invite' | 'reschedule' | 'rejection' | 'offer' | 'assignment' | 'custom';
  name: string;
  subject: string;
  body: string;
}
const KINDS: Tpl['kind'][] = ['interview_invite', 'reschedule', 'rejection', 'offer', 'assignment', 'custom'];

export function TemplateEditor({ templates }: { templates: Tpl[] }) {
  const router = useRouter();
  const { run, busy } = useRun();
  const [cur, setCur] = useState<Tpl | null>(templates[0] ?? null);
  const [prev, setPrev] = useState<{ subject: string; body: string } | null>(null);
  return (
    <section className="card" aria-labelledby="te-h">
      <div className="card-head">
        <h2 id="te-h">Email templates</h2>
        <Button size="sm" onClick={() => { setCur({ kind: 'custom', name: '', subject: '', body: '' }); setPrev(null); }}>
          New template
        </Button>
      </div>
      <div className="card-body hb-grid2">
        <ul className="m-0 grid gap-1 p-0" style={{ listStyle: 'none' }}>
          {templates.map((t) => (
            <li key={t.id}>
              <button type="button" className="btn btn-sm" aria-pressed={cur?.id === t.id} onClick={() => { setCur(t); setPrev(null); }}>
                {t.name} <span className="muted">({t.kind.replace('_', ' ')})</span>
              </button>
            </li>
          ))}
        </ul>
        {cur ? (
          <div className="grid gap-2">
            <label className="fl">
              Name
              <input className="inp" value={cur.name} maxLength={80} onChange={(e) => setCur({ ...cur, name: e.target.value })} />
            </label>
            <label className="fl">
              Kind
              <select className="inp" value={cur.kind} onChange={(e) => setCur({ ...cur, kind: e.target.value as Tpl['kind'] })}>
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k.replace('_', ' ')}
                  </option>
                ))}
              </select>
            </label>
            <label className="fl">
              Subject
              <input className="inp" value={cur.subject} maxLength={300} onChange={(e) => setCur({ ...cur, subject: e.target.value })} />
            </label>
            <label className="fl">
              Message
              <textarea className="ta" rows={9} value={cur.body} onChange={(e) => setCur({ ...cur, body: e.target.value })} />
            </label>
            <p className="muted small m-0">Fields: {MERGE_FIELDS.map((f) => `{{${f}}}`).join(' ')}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                disabled={busy}
                onClick={async () => {
                  const r = await run(() => saveEmailTemplate(cur), 'Template saved');
                  if (r) {
                    setCur({ ...cur, id: r.id });
                    router.refresh();
                  }
                }}
              >
                Save template
              </Button>
              <Button
                disabled={busy}
                onClick={async () => {
                  const r = await run(() => renderEmail({ subject: cur.subject, body: cur.body }));
                  if (r) setPrev({ subject: r.subject, body: r.body });
                }}
              >
                Preview
              </Button>
              {cur.id ? (
                <Button
                  disabled={busy}
                  onClick={async () => {
                    const r = await run(() => deleteEmailTemplate(cur.id!), 'Template deleted');
                    if (r !== null) {
                      setCur(null);
                      router.refresh();
                    }
                  }}
                >
                  Delete
                </Button>
              ) : null}
            </div>
            {prev ? (
              <div className="hb-pre">
                <strong>{prev.subject}</strong>
                {'\n\n'}
                {prev.body}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
