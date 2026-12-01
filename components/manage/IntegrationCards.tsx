'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { StatusChip } from '@/components/ui/StatusChip';
import { useToast } from '@/components/ui/Toast';
import { saveIntegrationKey, testIntegrationKey, type IntegrationSummary } from '@/lib/actions/manage';

type Key = IntegrationSummary['key'];

const LABEL: Record<Key, { name: string; hint: string; placeholder: string }> = {
  groq: { name: 'Groq', hint: 'Main model', placeholder: 'Paste a Groq API key' },
  gemini: { name: 'Gemini', hint: 'Fallback model', placeholder: 'Paste a Gemini API key' },
  slack: { name: 'Slack', hint: 'Reminders, approvals and health alerts', placeholder: 'https://hooks.slack.com/services/...' },
  resend: { name: 'Resend', hint: 'Portal sign-in codes and health email', placeholder: 'Paste a Resend API key' },
};

/** Lower cards in Manage (spec 3.9): Pilot AI keys and Free integrations. Keys are masked; the full value never reaches the browser. */
export function IntegrationCards({ initial }: { initial: IntegrationSummary[] }) {
  const [items, setItems] = useState(initial);
  const get = (k: Key) => items.find((i) => i.key === k) ?? { key: k, masked: null, source: 'none' as const };
  return (
    <div className="mcards">
      <section className="card">
        <div className="card-head">Pilot · AI keys</div>
        <div className="card-body">
          <div className="kv2">
            {(['groq', 'gemini'] as const).map((k) => (
              <KeyRow key={k} item={get(k)} testable onSaved={(s) => setItems((xs) => xs.map((x) => (x.key === k ? s : x)))} />
            ))}
          </div>
        </div>
      </section>
      <section className="card">
        <div className="card-head">Free integrations</div>
        <div className="card-body">
          <div className="kv2">
            {(['slack', 'resend'] as const).map((k) => (
              <KeyRow key={k} item={get(k)} onSaved={(s) => setItems((xs) => xs.map((x) => (x.key === k ? s : x)))} />
            ))}
            <div className="k">Google Drive</div>
            <div className="flex items-center gap-2">
              <span className="text-[12px]">Monthly report PDFs are linked by their Drive URL. No key needed.</span>
              <span className="flex-1" />
              <StatusChip value="Ready" />
            </div>
            <div className="k">Supabase · Vercel</div>
            <div className="flex items-center gap-2">
              <span className="text-[12px]">
                Database, sign-in, realtime, files and hosting (free tiers). Set in the server environment.
              </span>
              <span className="flex-1" />
              <StatusChip value="Ready" />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

function KeyRow({ item, testable, onSaved }: { item: IntegrationSummary; testable?: boolean; onSaved: (s: IntegrationSummary) => void }) {
  const { toast } = useToast();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const meta = LABEL[item.key];

  async function save() {
    setBusy(true);
    const res = await saveIntegrationKey({ key: item.key, value });
    setBusy(false);
    if (!res.ok) return toast(res.fieldErrors?.value ?? res.error, { tone: 'error' });
    onSaved({ key: item.key, masked: res.data.masked, source: res.data.masked ? 'saved' : 'none' });
    setEditing(false);
    setValue('');
    toast(`${meta.name} ${res.data.masked ? 'key saved' : 'key removed'}`);
  }

  async function test() {
    setBusy(true);
    setResult(null);
    const res = await testIntegrationKey({ key: item.key as 'groq' | 'gemini' });
    setBusy(false);
    setResult({ ok: res.ok, text: res.ok ? res.data.message : res.error });
    toast(res.ok ? `${meta.name}: ${res.data.message}` : `${meta.name}: ${res.error}`, res.ok ? undefined : { tone: 'error' });
  }

  return (
    <>
      <div className="k">{meta.name}</div>
      <div className="flex flex-wrap items-center gap-2">
        {editing ? (
          <>
            <input
              className="inp max-w-[240px]"
              type="password"
              autoFocus
              autoComplete="off"
              value={value}
              placeholder={meta.placeholder}
              aria-label={`${meta.name} key`}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void save();
                if (e.key === 'Escape') setEditing(false);
              }}
            />
            <Button size="sm" variant="primary" disabled={busy} onClick={() => void save()}>
              Save
            </Button>
            <Button size="sm" variant="quiet" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            <input
              className="inp max-w-[200px]"
              readOnly
              value={item.masked ?? ''}
              placeholder="Not set"
              aria-label={`${meta.name} key (masked)`}
            />
            <Button size="sm" onClick={() => setEditing(true)}>
              {item.masked ? 'Replace' : 'Add'}
            </Button>
            {testable && item.masked ? (
              <Button size="sm" disabled={busy} onClick={() => void test()}>
                Test
              </Button>
            ) : null}
            <span className="flex-1" />
            <span className="text-[11px] text-muted">{item.source === 'env' ? 'From server environment' : meta.hint}</span>
            {testable ? (
              <span
                className="text-[11px]"
                role="status"
                aria-live="polite"
                data-testid={`test-result-${item.key}`}
                style={{
                  flexBasis: '100%',
                  minHeight: 16,
                  lineHeight: '16px',
                  color: result?.ok ? 'var(--ok, inherit)' : 'var(--bad, #b42318)',
                  overflowWrap: 'anywhere',
                }}
              >
                {result?.text ?? ''}
              </span>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}
