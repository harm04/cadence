'use server';

import { z } from 'zod';
import { ctx, requireAdmin, uuid } from './common';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from '@/lib/actions/result';
import { HiringError } from '@/lib/hiring/errors';
import { normalizeEmail, normalizePhone } from '@/lib/hiring/dedupe';

const MAX_RESUME = 5 * 1024 * 1024;
const RESUME_TYPES: Record<string, string> = { 'application/pdf': 'pdf', 'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx' };

const candidateInput = z.object({
  full_name: z.string().trim().min(1, 'Add a name.').max(120).optional(),
  email: z.string().trim().max(200).optional(),
  phone: z.string().trim().max(40).optional(),
  location: z.string().trim().max(120).nullable().optional(),
  current_company: z.string().trim().max(120).nullable().optional(),
  current_title: z.string().trim().max(120).nullable().optional(),
  experience_years: z.number().min(0).max(70).nullable().optional(),
  notice_period_days: z.number().int().min(0).max(365).nullable().optional(),
  linkedin_url: z.string().trim().url('Enter a full link.').max(300).or(z.literal('')).nullable().optional(),
  portfolio_url: z.string().trim().url('Enter a full link.').max(300).or(z.literal('')).nullable().optional(),
  source: z.string().trim().max(80).nullable().optional(),
  expected_ctc: z.number().int().min(0).nullable().optional(),
  current_ctc: z.number().int().min(0).nullable().optional(),
});

export async function updateCandidate(id: string, input: z.input<typeof candidateInput>): Promise<ActionResult<undefined>> {
  try {
    const p = candidateInput.safeParse(input);
    if (!p.success || !uuid.safeParse(id).success) return p.success ? fail('Bad request.') : fromZodError(p.error);
    const c = await ctx();
    const { expected_ctc, current_ctc, email, phone, ...rest } = p.data;
    const patch: Record<string, unknown> = { ...rest, updated_at: new Date().toISOString() };
    if (email !== undefined) {
      const e = normalizeEmail(email);
      if (email && !e) return fail('Enter a valid email.', { email: 'Enter a valid email.' });
      patch.email = e || null;
    }
    if (phone !== undefined) {
      patch.phone = phone || null;
      patch.phone_norm = normalizePhone(phone) || null;
    }
    if (patch.linkedin_url === '') patch.linkedin_url = null;
    if (patch.portfolio_url === '') patch.portfolio_url = null;
    const { data, error } = await c.db.from('candidates').update(patch).eq('id', id).select('id');
    if (error?.code === '23505') return fail('Another candidate already has that email.', { email: 'Already used by another candidate.' });
    if (error || !data?.length) return fail('Could not save. You may not have access to this candidate.');
    if (expected_ctc !== undefined || current_ctc !== undefined) {
      const comp: Record<string, unknown> = { candidate_id: id };
      if (expected_ctc !== undefined) comp.expected_ctc = expected_ctc;
      if (current_ctc !== undefined) comp.current_ctc = current_ctc;
      const r = await c.db.from('candidate_comp').upsert(comp, { onConflict: 'candidate_id' });
      if (r.error) return fail('Saved the profile, but you may not change salary fields.');
    }
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function addNote(candidateId: string, body: string, visibility: 'team' | 'admin' = 'team'): Promise<ActionResult<undefined>> {
  try {
    const p = z.object({ candidateId: uuid, body: z.string().trim().min(1, 'Write a note.').max(4000), visibility: z.enum(['team', 'admin']) }).safeParse({ candidateId, body, visibility });
    if (!p.success) return fromZodError(p.error);
    const c = await ctx();
    const { error } = await c.db.from('candidate_notes').insert({ candidate_id: p.data.candidateId, body: p.data.body, visibility: p.data.visibility, author_id: c.user.id });
    return error ? fail('Could not add the note. You may not have access.') : ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function addTags(candidateIds: string[], tags: string[], remove = false): Promise<ActionResult<{ updated: number }>> {
  try {
    const p = z.object({ ids: z.array(uuid).min(1).max(500), tags: z.array(z.string().trim().toLowerCase().min(1).max(40)).min(1).max(10) }).safeParse({ ids: candidateIds, tags });
    if (!p.success) return fromZodError(p.error);
    const c = await ctx();
    const { data } = await c.db.from('candidates').select('id, tags').in('id', p.data.ids);
    let updated = 0;
    for (const row of (data ?? []) as { id: string; tags: string[] }[]) {
      const next = remove ? row.tags.filter((t) => !p.data.tags.includes(t)) : [...new Set([...row.tags, ...p.data.tags])];
      if (next.join() === row.tags.join()) continue;
      const r = await c.db.from('candidates').update({ tags: next }).eq('id', row.id).select('id');
      if (r.data?.length) updated += 1;
    }
    return ok({ updated });
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Stores a PDF or Word resume in the private bucket. FormData fields: candidateId, file. */
export async function uploadResume(form: FormData): Promise<ActionResult<undefined>> {
  try {
    const id = form.get('candidateId');
    const file = form.get('file');
    if (typeof id !== 'string' || !uuid.safeParse(id).success || !(file instanceof File)) return fail('Choose a resume file.');
    const ext = RESUME_TYPES[file.type];
    if (!ext) return fail('Upload a PDF or Word file.');
    if (file.size > MAX_RESUME) return fail('The resume is over 5 MB.');
    const c = await ctx();
    const { data: cand } = await c.db.from('candidates').select('id, resume_path').eq('id', id).maybeSingle();
    if (!cand) return fail('Candidate not found or no access.');
    const path = `${id}/${crypto.randomUUID()}.${ext}`;
    const up = await c.adb.storage.from('hiring-resumes').upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, upsert: false });
    if (up.error) return fail('Could not store the resume. Try again.');
    const { data, error } = await c.db.from('candidates').update({ resume_path: path }).eq('id', id).select('id');
    if (error || !data?.length) {
      await c.adb.storage.from('hiring-resumes').remove([path]);
      return fail('You may not change this candidate.');
    }
    if (cand.resume_path) await c.adb.storage.from('hiring-resumes').remove([cand.resume_path as string]);
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** A five minute link to the resume, for anyone who can see this candidate. */
export async function getResumeUrl(candidateId: string): Promise<ActionResult<{ url: string; ext: string }>> {
  try {
    if (!uuid.safeParse(candidateId).success) return fail('Bad request.');
    const c = await ctx();
    const { data } = await c.db.from('candidates').select('resume_path').eq('id', candidateId).maybeSingle();
    const path = data?.resume_path as string | null | undefined;
    if (!path) return fail('No resume on file.');
    const s = await c.adb.storage.from('hiring-resumes').createSignedUrl(path, 300);
    if (!s.data?.signedUrl) throw new HiringError('Could not open the resume.');
    return ok({ url: s.data.signedUrl, ext: path.split('.').pop() ?? 'pdf' });
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Admin only. Erases personal data now and keeps the pipeline counts. Cannot be undone. */
export async function deleteCandidateData(candidateId: string): Promise<ActionResult<undefined>> {
  try {
    if (!uuid.safeParse(candidateId).success) return fail('Bad request.');
    const c = await ctx();
    requireAdmin(c.user, 'delete candidate data');
    const { data } = await c.adb.from('candidates').select('resume_path').eq('id', candidateId).maybeSingle();
    const r = await c.adb.rpc('hiring_anonymise', { p_candidate: candidateId });
    if (r.error) return fail('Could not delete the candidate data.');
    if (data?.resume_path) await c.adb.storage.from('hiring-resumes').remove([data.resume_path as string]);
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}
