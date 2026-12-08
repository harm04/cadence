'use client';

import { useEffect, useState } from 'react';
import { Button, Modal } from '@/components/ui';
import { confirmBulkSend, getEmailBrand, prepareBulkSend } from '@/lib/actions/hiring/email';
import type { Prepared } from '@/lib/actions/hiring/emailCore';
import type { EmailBrand } from '@/lib/hiring/emailHtml';
import { MERGE_FIELDS, unknownFields } from '@/lib/hiring/mergeFields';
import { EmailPreview } from './EmailPreview';
import { RecipientConfirm } from './RecipientConfirm';
import { SenderBanner, useRun } from './shared';

export interface TemplateOption {
  id: string;
  kind: string;
  name: string;
  subject: string;
  body: string;
  heading?: string | null;
  button_label?: string | null;
  button_link?: string | null;
}

export function BulkEmailComposer({ open, onClose, applicationIds, templates, senderOk, admin, onDone, initialKind }: { initialKind?: string; open: boolean; onClose: () => void; applicationIds: string[]; templates: TemplateOption[]; senderOk: boolean; admin: boolean; onDone: () => void }) {
  const { run, busy } = useRun();
  const first = templates.find((t) => t.kind === initialKind) ?? templates.find((t) => t.kind === 'custom') ?? templates[0];
  const [tplId, setTplId] = useState<string | null>(first?.id ?? null);
  const [subject, setSubject] = useState(first?.subject ?? '');
  const [body, setBody] = useState(first?.body ?? '');
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [warn, setWarn] = useState<string[]>([]);
  const [brand, setBrand] = useState<EmailBrand | null>(null);
  useEffect(() => {
    if (!open) return;
    void getEmailBrand().then((r) => r.ok && setBrand(r.data));
  }, [open]);
  const picked = templates.find((t) => t.id === tplId);

  function pickTemplate(id: string) {
    const t = templates.find((x) => x.id === id);
    setTplId(id || null);
    if (t) {
      setSubject(t.subject);
      setBody(t.body);
    }
  }

  async function review() {
    const unknown = [...new Set([...unknownFields(subject), ...unknownFields(body)])];
    setWarn(unknown.map((u) => `Unknown field {{${u}}}`));
    if (unknown.length) return;
    const p = await run(() => prepareBulkSend({ applicationIds, templateId: tplId, subject, body, sendAfterHours: 0 }));
    if (p) setPrepared(p);
  }

  async function send() {
    if (!prepared) return;
    const r = await run(() => confirmBulkSend(prepared.confirmToken), 'Emails queued');
    if (r) {
      setPrepared(null);
      onDone();
      onClose();
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={`Email ${applicationIds.length} candidate${applicationIds.length === 1 ? '' : 's'}`} width={760}>
      <SenderBanner ready={senderOk} admin={admin} />
      {prepared ? (
        <RecipientConfirm prepared={prepared} busy={busy} confirmLabel={`Send to ${prepared.recipients.length}`} onConfirm={() => void send()} onBack={() => setPrepared(null)} />
      ) : (
        <div className="grid gap-3">
          <label className="fl">
            Template
            <select className="inp" value={tplId ?? ''} onChange={(e) => pickTemplate(e.target.value)}>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label className="fl">
            Subject
            <input className="inp" value={subject} maxLength={300} onChange={(e) => setSubject(e.target.value)} />
          </label>
          <label className="fl">
            Message
            <textarea className="ta" rows={9} value={body} maxLength={20000} onChange={(e) => setBody(e.target.value)} />
          </label>
          <p className="muted small m-0">Merge fields: {MERGE_FIELDS.map((f) => `{{${f}}}`).join(' ')}</p>
          {brand ? <EmailPreview template={{ subject, body, heading: picked?.heading ?? null, button_label: picked?.button_label ?? null, button_link: picked?.button_link ?? null }} brand={brand} /> : null}
          {warn.map((w) => (
            <p key={w} className="err m-0" role="alert">
              {w}
            </p>
          ))}
          <div className="flex gap-2">
            <Button variant="primary" disabled={busy || !senderOk} onClick={() => void review()}>
              Review recipients
            </Button>
            <Button onClick={onClose}>Cancel</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
