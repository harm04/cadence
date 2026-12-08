'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button, useToast } from '@/components/ui';
import { commitImport, parseImport, previewImport, undoImport, type ParsedImport, type PreviewRow } from '@/lib/actions/hiring/import';
import type { Mapping } from '@/lib/hiring/importMap';
import { ColumnMapper } from './ColumnMapper';
import { DuplicateReview, defaultDecision, type Decision } from './DuplicateReview';
import { HiringNav, useRun } from './shared';

interface OpeningOpt {
  id: string;
  title: string;
  stages: { id: string; name: string; kind: string }[];
}

export function ImportWizard({ openings, initialOpening }: { openings: OpeningOpt[]; initialOpening: string | null }) {
  const { run, busy } = useRun();
  const { toast } = useToast();
  const [step, setStep] = useState<'source' | 'map' | 'review' | 'done'>('source');
  const [text, setText] = useState('');
  const [sheet, setSheet] = useState('');
  const [parsed, setParsed] = useState<ParsedImport | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [openingId, setOpeningId] = useState(initialOpening ?? openings[0]?.id ?? '');
  const [defaultSource, setDefaultSource] = useState('');
  const [consentSource, setConsentSource] = useState('');
  const [consent, setConsent] = useState(false);
  const [result, setResult] = useState<{ batchId: string; created: number; merged: number; skipped: number; errors: number } | null>(null);
  const [undone, setUndone] = useState(false);
  const opening = openings.find((o) => o.id === openingId);
  const applied = opening?.stages.find((s) => s.kind === 'applied') ?? opening?.stages[0];

  async function load() {
    const r = await run(() => parseImport(text ? { csv: text } : { sheetUrl: sheet }));
    if (r) {
      setParsed(r);
      setMapping(r.mapping);
      setText(r.text);
      setStep('map');
    }
  }

  async function review() {
    if (!parsed) return;
    const r = await run(() => previewImport({ csv: parsed.text, mapping: mapping as Record<string, number> }));
    if (!r) return;
    if (r.problems.length) return toast(r.problems[0]!, { tone: 'error' });
    setRows(r.rows);
    setDecisions(Object.fromEntries(r.rows.filter((x) => x.duplicate).map((x) => [String(x.index), defaultDecision(x.duplicate!.kind)])));
    setStep('review');
  }

  async function commit() {
    if (!parsed || !applied) return;
    const r = await run(() =>
      commitImport({ csv: parsed.text, mapping: mapping as Record<string, number>, openingId, stageId: applied.id, source: parsed.source, sourceRef: parsed.source === 'google_sheet' ? sheet : null, defaultSource: defaultSource || null, consentSource, consentConfirmed: consent as true, decisions }),
    );
    if (r) {
      setResult(r);
      setStep('done');
    }
  }

  const bad = rows.filter((r) => r.errors.length);

  return (
    <div className="grid gap-3">
      <HiringNav admin current="/hiring/import" />
      <section className="card" aria-labelledby="iw-h">
        <div className="card-head">
          <h2 id="iw-h">Import candidates</h2>
          <span className="muted small">{step === 'source' ? 'Step 1 of 3: file' : step === 'map' ? 'Step 2 of 3: columns' : step === 'review' ? 'Step 3 of 3: review' : 'Done'}</span>
        </div>
        <div className="card-body grid gap-3">
          {step === 'source' ? (
            <>
              <label className="fl">
                CSV file
                <input
                  className="inp"
                  type="file"
                  accept=".csv,text/csv"
                  data-testid="import-file"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) setText(await f.text());
                  }}
                />
              </label>
              <label className="fl">
                or paste CSV text
                <textarea className="ta" rows={5} value={text} onChange={(e) => setText(e.target.value)} />
              </label>
              <label className="fl">
                or a Google Sheets link (shared as &quot;Anyone with the link can view&quot;)
                <input className="inp" value={sheet} onChange={(e) => setSheet(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/..." />
              </label>
              <div>
                <Button variant="primary" disabled={busy || (!text.trim() && !sheet.trim())} onClick={() => void load()}>
                  Read the file
                </Button>
              </div>
            </>
          ) : null}
          {step === 'map' && parsed ? (
            <>
              <p className="m-0">
                {parsed.total} row{parsed.total === 1 ? '' : 's'} found.
              </p>
              <ColumnMapper headers={parsed.headers} sample={parsed.sample} mapping={mapping} onChange={setMapping} />
              <div className="flex gap-2">
                <Button onClick={() => setStep('source')}>Back</Button>
                <Button variant="primary" disabled={busy} onClick={() => void review()}>
                  Check for duplicates
                </Button>
              </div>
            </>
          ) : null}
          {step === 'review' ? (
            <>
              <p className="m-0">
                {rows.length} rows. {bad.length ? `${bad.length} cannot be imported (see below).` : 'All rows are valid.'}
              </p>
              {bad.length ? (
                <ul className="m-0 pl-4 small">
                  {bad.slice(0, 10).map((r) => (
                    <li key={r.index}>
                      Row {r.index + 2}: {r.errors.join(' ')}
                    </li>
                  ))}
                </ul>
              ) : null}
              <DuplicateReview rows={rows} decisions={decisions} onChange={setDecisions} />
              <div className="hb-grid2">
                <label className="fl">
                  Opening
                  <select className="inp" value={openingId} onChange={(e) => setOpeningId(e.target.value)}>
                    {openings.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="fl">
                  Source for rows with none (optional)
                  <input className="inp" value={defaultSource} maxLength={60} onChange={(e) => setDefaultSource(e.target.value)} placeholder="Careers page, referral, job board" />
                </label>
              </div>
              <label className="fl">
                Where does the candidates&apos; consent come from?
                <input className="inp" value={consentSource} maxLength={200} onChange={(e) => setConsentSource(e.target.value)} placeholder="For example: applied on our careers page" />
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> I confirm we may store and contact these candidates for this hiring process.
              </label>
              <div className="flex gap-2">
                <Button onClick={() => setStep('map')}>Back</Button>
                <Button variant="primary" disabled={busy || !consent || consentSource.trim().length < 3 || !openingId} onClick={() => void commit()}>
                  Import {rows.length - bad.length} candidates
                </Button>
              </div>
            </>
          ) : null}
          {step === 'done' && result ? (
            <div className="grid gap-2" data-testid="import-done">
              <p className="m-0">
                Created {result.created}, merged {result.merged}, skipped {result.skipped}
                {result.errors ? `, ${result.errors} with errors` : ''}.
              </p>
              <div className="flex gap-2">
                <Link className="btn btn-primary" href={`/hiring/openings/${openingId}`}>
                  Open the pipeline
                </Link>
                <Button
                  disabled={busy || undone}
                  onClick={async () => {
                    const r = await run(() => undoImport(result.batchId), 'Import undone');
                    if (r) setUndone(true);
                  }}
                >
                  {undone ? 'Undone' : 'Undo this import (24 hours)'}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
