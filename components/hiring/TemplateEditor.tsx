'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Button, ConfirmDialog, Modal, useToast } from '@/components/ui';
import { sendTemplateTest } from '@/lib/actions/hiring/email';
import { deleteEmailTemplate, resetEmailTemplate, saveEmailTemplate } from '@/lib/actions/hiring/settings';
import type { EmailBrand } from '@/lib/hiring/emailHtml';
import { MERGE_FIELDS, MERGE_LABELS, unknownFields } from '@/lib/hiring/mergeFields';
import { defaultFor, TEMPLATE_GROUPS } from '@/lib/hiring/templateDefaults';
import { EmailPreview } from './EmailPreview';
import { insertAtCursor } from './insertAtCursor';
import { Pill, useRun } from './shared';

export interface Tpl {
  id: string;
  kind: 'interview_invite' | 'reschedule' | 'rejection' | 'offer' | 'custom';
  name: string;
  subject: string;
  heading: string | null;
  body: string;
  button_label: string | null;
  button_link: 'offer_link' | 'interview_link' | null;
  system_key: string | null;
  description: string | null;
}

interface Draft {
  name: string;
  subject: string;
  heading: string;
  body: string;
  button_label: string;
  button_link: '' | 'offer_link' | 'interview_link';
}
const toDraft = (t: Tpl | null): Draft => ({ name: t?.name ?? '', subject: t?.subject ?? '', heading: t?.heading ?? '', body: t?.body ?? '', button_label: t?.button_label ?? '', button_link: t?.button_link ?? '' });
const NEW = 'new';
const CUSTOM_DESC = 'Your own message. Send it from the candidate list or an opening.';

function isEdited(t: Tpl): boolean {
  const d = t.system_key ? defaultFor(t.system_key) : undefined;
  if (!d) return false;
  return t.subject !== d.subject || (t.heading ?? '') !== d.heading || t.body !== d.body || (t.button_label ?? '') !== (d.button_label ?? '') || (t.button_link ?? '') !== (d.button_link ?? '');
}

export function TemplateEditor({ templates, brand, senderOk }: { templates: Tpl[]; brand: EmailBrand; senderOk: boolean }) {
  const router = useRouter();
  const { run, busy } = useRun();
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [sel, setSel] = useState<string>(templates.find((t) => t.system_key === 'interview_invite')?.id ?? templates[0]?.id ?? NEW);
  const current = templates.find((t) => t.id === sel) ?? null;
  const [draft, setDraft] = useState<Draft>(toDraft(current));
  const [base, setBase] = useState<Draft>(toDraft(current));
  const [err, setErr] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<{ type: 'select'; id: string } | { type: 'href'; href: string } | null>(null);
  const [confirm, setConfirm] = useState<null | 'reset' | 'delete'>(null);
  const last = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(base);

  // leaving the page with unsaved edits
  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || e.metaKey || e.ctrlKey) return;
      const u = new URL(a.href, window.location.href);
      if (u.origin !== window.location.origin || u.pathname === window.location.pathname) return;
      e.preventDefault();
      e.stopPropagation();
      setPending({ type: 'href', href: u.pathname + u.search });
    };
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty]);

  function open(id: string) {
    const t = templates.find((x) => x.id === id) ?? null;
    setSel(id);
    const d = toDraft(t);
    setDraft(d);
    setBase(d);
    setErr({});
  }
  function request(id: string) {
    if (id === sel) return;
    if (dirty) setPending({ type: 'select', id });
    else open(id);
  }
  const set = (k: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setDraft((p) => ({ ...p, [k]: e.target.value }));
  const track = { onFocus: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => void (last.current = e.target) };

  const isNew = sel === NEW;
  const builtIn = !!current?.system_key;
  const unknown = {
    subject: unknownFields(draft.subject),
    heading: unknownFields(draft.heading),
    body: unknownFields(draft.body),
    button_label: unknownFields(draft.button_label),
  };
  const anyUnknown = Object.values(unknown).some((u) => u.length);
  const buttonHalf = !!draft.button_label.trim() !== !!draft.button_link;
  const canSave = dirty && !anyUnknown && !buttonHalf && !!draft.subject.trim() && !!draft.body.trim() && (builtIn || !!draft.name.trim());

  async function save() {
    setErr({});
    setSaving(true);
    try {
      const r = await saveEmailTemplate({ id: isNew ? undefined : sel, name: builtIn ? (current?.name ?? '') : draft.name, subject: draft.subject, heading: draft.heading, body: draft.body, button_label: draft.button_label, button_link: draft.button_link });
      if (!r.ok) {
        setErr({ form: r.error });
        toast(r.error, { tone: 'error' });
        return;
      }
      toast('Template saved');
      setBase(draft);
      if (isNew) setSel(r.data.id);
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  const chip = (f: (typeof MERGE_FIELDS)[number]) => (
    <button key={f} type="button" className="btn btn-sm" onMouseDown={(e) => e.preventDefault()} onClick={() => insertAtCursor(last.current, `{{${f}}}`)}>
      {MERGE_LABELS[f]}
    </button>
  );
  const flag = (u: string[]) => (u.length ? <span className="err small">Unknown field: {u.map((x) => `{{${x}}}`).join(' ')}</span> : null);

  const customRows = templates.filter((t) => !t.system_key);
  const description = isNew ? CUSTOM_DESC : (current?.description ?? CUSTOM_DESC);
  const title = isNew ? (draft.name.trim() || 'New custom template') : (current?.name ?? '');

  return (
    <section className="card" aria-labelledby="te-h" data-testid="template-editor">
      <div className="card-head">
        <h2 id="te-h">Email templates</h2>
      </div>
      <div className="card-body" style={{ display: 'grid', gridTemplateColumns: '280px 1fr', gap: 16 }}>
        <nav aria-label="Templates" className="grid gap-3" style={{ alignContent: 'start' }}>
          {TEMPLATE_GROUPS.map((g) => {
            const rows = g.keys ? g.keys.map((k) => templates.find((t) => t.system_key === k)).filter((t): t is Tpl => !!t) : customRows;
            return (
              <div key={g.id} data-testid={`group-${g.id}`}>
                <strong className="small">{g.title}</strong>
                <ul className="m-0 grid gap-1 p-0 mt-1" style={{ listStyle: 'none' }}>
                  {rows.map((t) => (
                    <li key={t.id}>
                      <button type="button" className="btn w-full" style={{ textAlign: 'left', display: 'block' }} aria-pressed={sel === t.id} onClick={() => request(t.id)} data-testid="template-item">
                        <span>
                          {t.name} {t.system_key && isEdited(t) ? <Pill tone="warn">Edited</Pill> : null}
                        </span>
                        <span className="muted small" style={{ display: 'block' }}>
                          {t.description ?? CUSTOM_DESC}
                        </span>
                      </button>
                    </li>
                  ))}
                  {g.id === 'custom' && isNew ? (
                    <li>
                      <button type="button" className="btn w-full" aria-pressed style={{ textAlign: 'left' }}>
                        New custom template
                      </button>
                    </li>
                  ) : null}
                  {g.id === 'custom' && !rows.length && !isNew ? <li className="muted small">No custom templates yet.</li> : null}
                </ul>
                {g.id === 'custom' ? (
                  <div className="mt-2">
                    <Button size="sm" onClick={() => (dirty ? setPending({ type: 'select', id: NEW }) : open(NEW))} data-testid="new-template">
                      New custom template
                    </Button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </nav>

        <div className="grid gap-3" style={{ alignContent: 'start' }} data-testid="template-pane">
          <div>
            <h3 className="m-0" data-testid="template-title">
              {title}
            </h3>
            <p className="muted small m-0" data-testid="template-used-for">
              Used for: {description}
            </p>
          </div>
          {!builtIn ? (
            <label className="fl">
              Name
              <input className="inp" name="tpl_name" value={draft.name} maxLength={80} onChange={set('name')} {...track} />
            </label>
          ) : null}
          <div className="flex flex-wrap gap-1" aria-label="Insert a field" data-testid="chips">
            {MERGE_FIELDS.map(chip)}
          </div>
          <label className="fl">
            Subject
            <input className="inp" name="tpl_subject" value={draft.subject} maxLength={300} onChange={set('subject')} {...track} />
            {flag(unknown.subject)}
          </label>
          <label className="fl">
            Heading (optional)
            <input className="inp" name="tpl_heading" value={draft.heading} maxLength={120} onChange={set('heading')} {...track} />
            {flag(unknown.heading)}
          </label>
          <label className="fl">
            Body
            <textarea className="ta" name="tpl_body" rows={10} value={draft.body} maxLength={20000} onChange={set('body')} {...track} />
            {flag(unknown.body)}
          </label>
          <div className="hb-grid2">
            <label className="fl">
              Button label
              <input className="inp" name="tpl_button_label" value={draft.button_label} maxLength={60} onChange={set('button_label')} {...track} />
              {flag(unknown.button_label)}
            </label>
            <label className="fl">
              Button link
              <select className="inp" name="tpl_button_link" value={draft.button_link} onChange={set('button_link')}>
                <option value="">None</option>
                <option value="offer_link">Offer link</option>
                <option value="interview_link">Interview link</option>
              </select>
            </label>
          </div>
          {buttonHalf ? <span className="err small">A button needs both a label and a link. Fill in both or clear both.</span> : null}
          {err.form ? (
            <p className="err small m-0" role="alert">
              {err.form}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" disabled={busy || saving || !canSave} onClick={() => void save()}>
              Save
            </Button>
            {builtIn ? (
              <Button disabled={busy} onClick={() => setConfirm('reset')}>
                Reset to default
              </Button>
            ) : null}
            {!builtIn && !isNew ? (
              <Button disabled={busy} onClick={() => setConfirm('delete')}>
                Delete
              </Button>
            ) : null}
            <Button
              disabled={busy || isNew || !senderOk}
              title={!senderOk ? 'Verify the hiring sender first.' : 'Sends the saved version to your work email.'}
              onClick={async () => {
                const r = await run(() => sendTemplateTest(sel));
                if (r) toast(`Test sent to ${r.to}`);
              }}
            >
              Send test to me
            </Button>
            {!senderOk ? <span className="muted small">Verify the hiring sender to send a test.</span> : null}
            {dirty && senderOk ? <span className="muted small">The test uses the saved version.</span> : null}
          </div>
          <EmailPreview template={{ subject: draft.subject, heading: draft.heading, body: draft.body, button_label: draft.button_label || null, button_link: draft.button_link || null }} brand={brand} />
        </div>
      </div>

      <Modal
        open={!!pending}
        onClose={() => setPending(null)}
        title="Discard your changes?"
        width={440}
        footer={
          <>
            <Button variant="quiet" onClick={() => setPending(null)}>
              Keep editing
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                const p = pending;
                setPending(null);
                if (!p) return;
                if (p.type === 'select') open(p.id);
                else {
                  setBase(draft);
                  router.push(p.href);
                }
              }}
            >
              Discard changes
            </Button>
          </>
        }
      >
        <p className="m-0">This template has changes you have not saved.</p>
      </Modal>
      <ConfirmDialog
        open={confirm === 'reset'}
        title="Reset to the built-in text?"
        confirmLabel="Reset to default"
        busyLabel="Resetting"
        danger
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          const r = await run(() => resetEmailTemplate(sel), 'Template reset');
          if (r === null) return false;
          const d = defaultFor(current?.system_key ?? '');
          if (d) {
            const nd = toDraft({ ...(current as Tpl), subject: d.subject, heading: d.heading, body: d.body, button_label: d.button_label, button_link: d.button_link });
            setDraft(nd);
            setBase(nd);
          }
          router.refresh();
        }}
      >
        This overwrites the subject, heading, body and button with the built-in wording. Your edits are lost.
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'delete'}
        title="Delete this template?"
        confirmLabel="Delete"
        busyLabel="Deleting"
        danger
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          const r = await run(() => deleteEmailTemplate(sel), 'Template deleted');
          if (r === null) return false;
          const next = templates.find((t) => t.system_key === 'interview_invite')?.id ?? NEW;
          open(next);
          router.refresh();
        }}
      >
        The template is removed. Emails already sent are not affected.
      </ConfirmDialog>
    </section>
  );

}
