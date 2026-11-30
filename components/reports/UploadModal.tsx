'use client';

import { useEffect, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { cx } from '@/components/ui/cx';
import { saveReport } from '@/lib/actions/reports';
import { formatSize } from '@/lib/chat/model';
import { getBrowserClient } from '@/lib/supabase/client';
import type { ReportRow } from './ReportsView';

const TYPES = ['Monthly SEO report', 'Monthly SEO + GBP', 'GBP insights', 'Website audit'] as const;
const MAX = 20 * 1024 * 1024;

interface Props {
  open: boolean;
  onClose: () => void;
  /** The saved row, so the list shows it at once (QA item 17). */
  onSaved: (row: ReportRow) => void;
  clients: Array<{ id: string; code: string; name: string }>;
  clientId: string | null;
  months: Array<{ key: string; label: string }>;
}

/** Upload modal (spec 3.7): PDF (max 20 MB) straight to private Storage, or a Google Drive link. */
export function UploadModal({ open, onClose, onSaved, clients, clientId, months }: Props) {
  const [client, setClient] = useState(clientId ?? clients[0]?.id ?? '');
  const [month, setMonth] = useState(months[0]?.key ?? '');
  const [type, setType] = useState<(typeof TYPES)[number]>(TYPES[0]);
  const [file, setFile] = useState<File | null>(null);
  const [link, setLink] = useState('');
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Which step is running, so the dialog shows progress instead of a silent wait (QA round 2, item 5). */
  const [stage, setStage] = useState<'upload' | 'save' | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const wasOpen = useRef(false);
  useEffect(() => {
    const opening = open && !wasOpen.current;
    wasOpen.current = open;
    if (!opening) return;
    setClient(clientId ?? clients[0]?.id ?? '');
    setMonth(months[0]?.key ?? '');
    setType(TYPES[0]);
    setFile(null);
    setLink('');
    setHidden(false);
    setError(null);
  }, [open, clientId, clients, months]);

  function pick(f: File | undefined | null) {
    if (!f) return;
    if (f.type !== 'application/pdf' && !/\.pdf$/i.test(f.name)) return setError('Please choose a PDF file');
    if (f.size > MAX) return setError('That PDF is larger than 20 MB');
    setError(null);
    setFile(f);
  }

  async function save() {
    if (!file && !link.trim()) return setError('Add a PDF or a Google Drive link');
    const c = clients.find((x) => x.id === client);
    if (!c) return setError('Pick a client');
    setBusy(true);
    setStage(file ? 'upload' : 'save');
    setError(null);
    let storagePath: string | null = null;
    if (file) {
      const sb = getBrowserClient();
      if (!sb) {
        setBusy(false);
        setStage(null);
        return setError('Supabase is not configured.');
      }
      storagePath = `${c.code}/${month}/${crypto.randomUUID()}.pdf`;
      const { error: upError } = await sb.storage
        .from('client-reports')
        .upload(storagePath, file, { contentType: 'application/pdf', upsert: false });
      if (upError) {
        setBusy(false);
        setStage(null);
        return setError(`Upload failed: ${upError.message}`);
      }
    }
    setStage('save');
    const res = await saveReport({
      clientId: c.id,
      month,
      reportType: type,
      storagePath,
      fileName: file?.name ?? null,
      driveUrl: file ? null : link.trim(),
      hidden,
    });
    setBusy(false);
    setStage(null);
    if (!res.ok) {
      if (storagePath) await getBrowserClient()?.storage.from('client-reports').remove([storagePath]);
      return setError(res.fieldErrors ? (Object.values(res.fieldErrors)[0] ?? res.error) : res.error);
    }
    onSaved({
      id: res.data.id,
      clientId: c.id,
      clientName: c.name,
      clientCode: c.code,
      month: months.find((m) => m.key === month)?.label ?? month,
      monthKey: month,
      type,
      uploaded: new Date().toISOString(),
      status: 'Ready',
      fileName: file ? file.name : null,
      driveUrl: file ? null : link.trim(),
      hasFile: Boolean(file),
      hidden,
    });
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={620}
      title="Upload monthly report"
      footer={
        <>
          <Button variant="quiet" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy} aria-busy={busy || undefined} onClick={() => void save()}>
            {stage === 'upload' ? 'Uploading' : busy ? 'Saving' : 'Save report'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-3 gap-3">
        <label className="fl">
          Client
          <select className="inp" aria-label="Client" value={client} onChange={(e) => setClient(e.target.value)}>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="fl">
          Month
          <select className="inp" value={month} onChange={(e) => setMonth(e.target.value)}>
            {months.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <label className="fl">
          Report type
          <select className="inp" value={type} onChange={(e) => setType(e.target.value as (typeof TYPES)[number])}>
            {TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
      </div>
      <div
        className={cx('drop', over && 'over', file && 'has')}
        role="button"
        tabIndex={0}
        aria-label="Choose a PDF"
        onClick={() => input.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          pick(e.dataTransfer.files[0]);
        }}
      >
        <Upload size={18} aria-hidden="true" />
        <div>
          {file ? (
            `${file.name} · ${Math.max(1, Math.round(file.size / 1024))} KB`
          ) : (
            <>
              Drop the PDF here or <u>choose a file</u>
            </>
          )}
        </div>
        <div className="text-[11.5px] text-muted">PDF only, up to 20 MB</div>
      </div>
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={(e) => pick(e.target.files?.[0])}
        data-testid="report-file"
      />
      <div className="or">
        <span>or paste a Google Drive link</span>
      </div>
      <input
        className="inp"
        value={link}
        disabled={Boolean(file)}
        onChange={(e) => setLink(e.target.value)}
        placeholder="https://drive.google.com/file/d/..."
        aria-label="Google Drive link"
        autoComplete="off"
      />
      <label className="mt-3 flex items-center gap-2 text-[12.5px]">
        <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /> Hide from client for now
      </label>
      {stage ? (
        <div className="upl-progress" role="status" aria-live="polite">
          <div className="upl-bar" aria-hidden="true">
            <span />
          </div>
          <span className="small muted">
            {stage === 'upload' ? `Step 1 of 2: uploading ${file?.name ?? 'the PDF'}${file ? ` (${formatSize(file.size)})` : ''}` : file ? 'Step 2 of 2: saving the report' : 'Saving the report'}
          </span>
        </div>
      ) : null}
      {error ? (
        <p className="err mt-2" role="alert">
          {error}
        </p>
      ) : null}
    </Modal>
  );
}
