'use server';

import { z } from 'zod';
import { AuthorityError, can } from '@/lib/auth/permissions';
import { ctx, roleOnOpening, uuid, type Ctx } from './common';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from '@/lib/actions/result';
import { assertPublicUrl } from '@/lib/tracker/linkCheck';
import { parseCsv, sheetCsvUrl } from '@/lib/hiring/csv';
import { findDuplicate, normalizeEmail, normalizePhone, type DuplicateKind, type KnownCandidate } from '@/lib/hiring/dedupe';
import { HiringError } from '@/lib/hiring/errors';
import { applyMapping, guessMapping, mappingProblems, type CandidateDraft, type Mapping } from '@/lib/hiring/importMap';
import type { HDb } from '@/lib/hiring/db';

const MAX_ROWS = 2000;
const MAX_CHARS = 1_800_000;

const mappingSchema = z.record(z.string(), z.number().int().min(0).max(200));

async function loadKnown(adb: HDb): Promise<KnownCandidate[]> {
  const { data } = await adb.from('candidates').select('id, full_name, email, phone_norm, current_company').is('anonymised_at', null).limit(50000);
  return (data ?? []) as KnownCandidate[];
}

export interface ParsedImport {
  text: string;
  headers: string[];
  sample: string[][];
  total: number;
  mapping: Mapping;
  source: 'csv' | 'google_sheet';
}

/** Reads the pasted/uploaded CSV text, or a Google Sheet that is readable by link. */
export async function parseImport(input: { csv?: string; sheetUrl?: string }): Promise<ActionResult<ParsedImport>> {
  try {
    const c = await ctx();
    if (!can(c.user, 'hiring.view', { role: c.user.role === 'admin' ? 'hiring_manager' : null }) && !(await anyManagerRole(c))) throw new AuthorityError('hiring.view', 'Only an Admin or a hiring manager can import candidates.');
    let text = input.csv ?? '';
    let source: 'csv' | 'google_sheet' = 'csv';
    if (!text && input.sheetUrl) {
      const url = sheetCsvUrl(input.sheetUrl);
      if (!url) return fail('Paste a Google Sheets link (docs.google.com/spreadsheets/d/...).', { sheetUrl: 'Not a Google Sheets link.' });
      await assertPublicUrl(url);
      const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15_000) }).catch(() => null);
      const body = res?.ok ? await res.text() : '';
      if (!body || /^\s*<(!doctype|html)/i.test(body)) return fail('Could not read that sheet. Share it as "Anyone with the link can view", or download it as CSV and upload the file.');
      text = body;
      source = 'google_sheet';
    }
    if (!text.trim()) return fail('Choose a CSV file or paste a Google Sheets link.');
    if (text.length > MAX_CHARS) return fail('That file is too large. Split it into files under about 1.8 MB.');
    const p = parseCsv(text);
    if (!p.headers.length || !p.rows.length) return fail('The file has no rows. The first row must be the column names.');
    if (p.rows.length > MAX_ROWS) return fail(`Import up to ${MAX_ROWS} rows at a time. This file has ${p.rows.length}.`);
    return ok({ text, headers: p.headers, sample: p.rows.slice(0, 5), total: p.rows.length, mapping: guessMapping(p.headers), source });
  } catch (err) {
    return fromUnknownError(err);
  }
}

async function anyManagerRole(c: Ctx): Promise<boolean> {
  if (c.user.role === 'admin') return true;
  const { data } = await c.db.from('opening_team').select('role').eq('user_id', c.user.id).in('role', ['hiring_manager', 'coordinator']).limit(1);
  return !!data?.length;
}

export interface PreviewRow {
  index: number;
  draft: CandidateDraft;
  errors: string[];
  duplicate: { kind: DuplicateKind | 'in_file'; candidateId: string | null; name: string | null; email: string | null } | null;
}

export async function previewImport(input: { csv: string; mapping: Record<string, number> }): Promise<ActionResult<{ rows: PreviewRow[]; problems: string[] }>> {
  try {
    const m = mappingSchema.safeParse(input.mapping);
    if (!m.success) return fromZodError(m.error);
    const c = await ctx();
    if (!(await anyManagerRole(c))) throw new AuthorityError('hiring.view', 'Only an Admin or a hiring manager can import candidates.');
    const mapping = m.data as Mapping;
    const problems = mappingProblems(mapping);
    if (problems.length) return ok({ rows: [], problems });
    const parsed = parseCsv(input.csv);
    const known = await loadKnown(c.adb);
    const byId = new Map(known.map((k) => [k.id, k]));
    const seen = new Set<string>();
    const rows: PreviewRow[] = parsed.rows.slice(0, MAX_ROWS).map((r, index) => {
      const { draft, errors } = applyMapping(r, mapping);
      let duplicate: PreviewRow['duplicate'] = null;
      const key = normalizeEmail(draft.email) ?? normalizePhone(draft.phone);
      if (!errors.length) {
        const hit = findDuplicate(draft, known);
        if (hit) {
          const k = byId.get(hit.candidateId);
          duplicate = { kind: hit.kind, candidateId: hit.candidateId, name: k?.full_name ?? null, email: k?.email ?? null };
        } else if (key && seen.has(key)) duplicate = { kind: 'in_file', candidateId: null, name: null, email: null };
        if (key) seen.add(key);
      }
      return { index, draft, errors, duplicate };
    });
    return ok({ rows, problems: [] });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const commitInput = z.object({
  csv: z.string().min(1).max(MAX_CHARS),
  mapping: mappingSchema,
  openingId: uuid,
  stageId: uuid,
  source: z.enum(['csv', 'google_sheet']),
  sourceRef: z.string().max(300).nullable().optional(),
  defaultSource: z.string().max(60).nullable().optional(),
  consentSource: z.string().trim().min(3, 'Say where the consent comes from, for example "Applied on our careers page".').max(200),
  consentConfirmed: z.literal(true, { message: 'Confirm the consent basis.' }),
  decisions: z.record(z.string(), z.enum(['merge', 'skip', 'create'])).default({}),
});

export async function commitImport(input: z.input<typeof commitInput>): Promise<ActionResult<{ batchId: string; created: number; merged: number; skipped: number; errors: number }>> {
  try {
    const p = commitInput.safeParse(input);
    if (!p.success) return fromZodError(p.error);
    const c = await ctx();
    const d = p.data;
    const role = await roleOnOpening(c, d.openingId);
    if (!can(c.user, 'hiring.move', role)) throw new AuthorityError('hiring.move', 'Only an Admin or this opening\'s hiring manager can import candidates.');
    const { data: stage } = await c.adb.from('opening_stages').select('id').eq('id', d.stageId).eq('opening_id', d.openingId).maybeSingle();
    if (!stage) return fail('That stage does not belong to this opening.');
    const mapping = d.mapping as Mapping;
    const problems = mappingProblems(mapping);
    if (problems.length) return fail(problems[0]!);
    const parsed = parseCsv(d.csv);
    const known = await loadKnown(c.adb);
    const batchId = crypto.randomUUID();
    const now = new Date().toISOString();
    let created = 0;
    let merged = 0;
    let skipped = 0;
    const errors: { row: number; message: string }[] = [];
    const seen = new Set<string>();

    const link = async (candidateId: string) => {
      const { error } = await c.adb.from('applications').insert({ candidate_id: candidateId, opening_id: d.openingId, stage_id: d.stageId, import_batch_id: batchId, owner_id: c.user.id });
      return !error;
    };

    for (const [index, raw] of parsed.rows.slice(0, MAX_ROWS).entries()) {
      const { draft, errors: rowErrors } = applyMapping(raw, mapping);
      if (rowErrors.length) {
        errors.push({ row: index + 2, message: rowErrors[0]! });
        continue;
      }
      const key = normalizeEmail(draft.email) ?? normalizePhone(draft.phone);
      if (key && seen.has(key)) {
        skipped += 1;
        continue;
      }
      if (key) seen.add(key);
      const hit = findDuplicate(draft, known);
      const decision = d.decisions[String(index)] ?? (hit ? (hit.kind === 'possible' ? 'create' : 'merge') : 'create');
      if (decision === 'skip') {
        skipped += 1;
        continue;
      }
      if (hit && decision === 'merge') {
        const { data: cur } = await c.adb.from('candidates').select('*').eq('id', hit.candidateId).maybeSingle();
        if (cur) {
          const fill: Record<string, unknown> = {};
          for (const k of ['location', 'current_company', 'current_title', 'experience_years', 'notice_period_days', 'linkedin_url', 'portfolio_url', 'source', 'source_detail'] as const) {
            if ((cur[k] === null || cur[k] === undefined) && draft[k] !== null) fill[k] = draft[k];
          }
          if (!cur.phone && draft.phone) Object.assign(fill, { phone: draft.phone, phone_norm: normalizePhone(draft.phone) });
          if (draft.tags.length) fill.tags = [...new Set([...(cur.tags ?? []), ...draft.tags])];
          if (Object.keys(fill).length) await c.adb.from('candidates').update(fill).eq('id', hit.candidateId);
          await link(hit.candidateId);
          merged += 1;
        }
        continue;
      }
      const { data: row, error } = await c.adb
        .from('candidates')
        .insert({
          full_name: draft.full_name,
          email: draft.email,
          phone: draft.phone,
          phone_norm: normalizePhone(draft.phone),
          location: draft.location,
          current_company: draft.current_company,
          current_title: draft.current_title,
          experience_years: draft.experience_years,
          notice_period_days: draft.notice_period_days,
          linkedin_url: draft.linkedin_url,
          portfolio_url: draft.portfolio_url,
          source: draft.source ?? d.defaultSource ?? null,
          source_detail: draft.source_detail,
          tags: draft.tags,
          consent_at: now,
          consent_source: d.consentSource,
          import_batch_id: batchId,
          created_by: c.user.id,
        })
        .select('id')
        .single();
      if (error || !row) {
        errors.push({ row: index + 2, message: 'Could not save this row (maybe a duplicate email).' });
        continue;
      }
      if (draft.expected_ctc !== null || draft.current_ctc !== null) await c.adb.from('candidate_comp').insert({ candidate_id: row.id, expected_ctc: draft.expected_ctc, current_ctc: draft.current_ctc });
      await link(row.id);
      known.push({ id: row.id, full_name: draft.full_name, email: draft.email, phone_norm: normalizePhone(draft.phone), current_company: draft.current_company });
      created += 1;
    }

    const { error: batchError } = await c.adb.from('import_batches').insert({
      id: batchId,
      opening_id: d.openingId,
      source: d.source,
      source_ref: d.sourceRef ?? null,
      mapping,
      total: parsed.rows.length,
      created,
      merged,
      skipped,
      errors,
      created_by: c.user.id,
    });
    if (batchError) throw new HiringError('The candidates were imported but the import record could not be saved.');
    // One event per new application so the funnel and history are complete.
    const { data: apps } = await c.adb.from('applications').select('id').eq('import_batch_id', batchId);
    if (apps?.length) await c.adb.from('application_events').insert(apps.map((a: { id: string }) => ({ application_id: a.id, kind: 'import', to_stage: d.stageId, payload: { batchId }, actor_id: c.user.id })));
    return ok({ batchId, created, merged, skipped, errors: errors.length });
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Within 24 hours: removes the applications and the candidates this import created. Merged candidates stay. */
export async function undoImport(batchId: string): Promise<ActionResult<{ removed: number }>> {
  try {
    if (!uuid.safeParse(batchId).success) return fail('Bad import.');
    const c = await ctx();
    const { data: b } = await c.adb.from('import_batches').select('*').eq('id', batchId).maybeSingle();
    if (!b) return fail('That import was not found.');
    if (b.undone_at) return fail('That import was already undone.');
    if (Date.now() - new Date(b.created_at).getTime() > 24 * 3_600_000) return fail('An import can be undone within 24 hours. This one is older.');
    const role = await roleOnOpening(c, b.opening_id);
    if (!can(c.user, 'hiring.move', role)) throw new AuthorityError('hiring.move', 'Only an Admin or this opening\'s hiring manager can undo an import.');
    await c.adb.from('applications').delete().eq('import_batch_id', batchId);
    const { data: made } = await c.adb.from('candidates').select('id').eq('import_batch_id', batchId);
    let removed = 0;
    for (const cand of (made ?? []) as { id: string }[]) {
      const { count } = await c.adb.from('applications').select('id', { count: 'exact', head: true }).eq('candidate_id', cand.id);
      if (!count) {
        await c.adb.from('candidates').delete().eq('id', cand.id);
        removed += 1;
      }
    }
    await c.adb.from('import_batches').update({ undone_at: new Date().toISOString() }).eq('id', batchId);
    return ok({ removed });
  } catch (err) {
    return fromUnknownError(err);
  }
}
