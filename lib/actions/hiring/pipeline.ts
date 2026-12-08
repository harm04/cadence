'use server';

import { z } from 'zod';
import { chunk, ctx, gate, logEvent, uuid, type Ctx } from './common';
import { confirmWithToken } from './emailCore';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from '@/lib/actions/result';
import { HiringError } from '@/lib/hiring/errors';

interface AppInfo {
  id: string;
  opening_id: string;
  stage_id: string;
  status: string;
}

async function loadApps(c: Ctx, ids: string[]): Promise<AppInfo[]> {
  const out: AppInfo[] = [];
  for (const part of chunk(ids, 200)) {
    const { data } = await c.db.from('applications').select('id, opening_id, stage_id, status').in('id', part);
    out.push(...((data ?? []) as AppInfo[]));
  }
  if (out.length !== new Set(ids).size) throw new HiringError('One of those candidates was not found or you do not have access.');
  return out;
}

async function stageOf(c: Ctx, stageId: string) {
  const { data } = await c.db.from('opening_stages').select('id, opening_id, kind, name').eq('id', stageId).maybeSingle();
  if (!data) throw new HiringError('That stage was not found.');
  return data as { id: string; opening_id: string; kind: string; name: string };
}

async function move(c: Ctx, ids: string[], stageId: string): Promise<number> {
  const stage = await stageOf(c, stageId);
  if (stage.kind === 'rejected') throw new HiringError('Use Reject to move candidates to Rejected, so the reason and email are handled.');
  const apps = await loadApps(c, ids);
  for (const oid of new Set(apps.map((a) => a.opening_id))) await gate(c, 'hiring.move', oid);
  if (apps.some((a) => a.opening_id !== stage.opening_id)) throw new HiringError('That stage belongs to a different opening.');
  const now = new Date().toISOString();
  let moved = 0;
  for (const a of apps) {
    if (a.stage_id === stageId && a.status === (stage.kind === 'hired' ? 'Hired' : 'Active')) continue;
    const patch: Record<string, unknown> = { stage_id: stageId, stage_entered_at: now, status: stage.kind === 'hired' ? 'Hired' : 'Active', reject_reason: null, rejected_at: null };
    if (stage.kind === 'hired') patch.hired_at = now;
    const { error } = await c.db.from('applications').update(patch).eq('id', a.id);
    if (error) throw new HiringError('Could not move a candidate. Check that you may move candidates on this opening.');
    await logEvent(c, a.id, 'stage_change', { from: a.stage_id, to: stageId });
    moved += 1;
  }
  return moved;
}

export async function moveApplication(applicationId: string, stageId: string): Promise<ActionResult<{ moved: number }>> {
  try {
    if (!uuid.safeParse(applicationId).success || !uuid.safeParse(stageId).success) return fail('Bad request.');
    return ok({ moved: await move(await ctx(), [applicationId], stageId) });
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function bulkMove(applicationIds: string[], stageId: string): Promise<ActionResult<{ moved: number }>> {
  try {
    const p = z.object({ ids: z.array(uuid).min(1).max(500), stageId: uuid }).safeParse({ ids: applicationIds, stageId });
    if (!p.success) return fromZodError(p.error);
    return ok({ moved: await move(await ctx(), p.data.ids, p.data.stageId) });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const rejectInput = z.object({
  ids: z.array(uuid).min(1).max(500),
  reason: z.string().trim().min(1, 'Pick a reason.').max(200),
  sendEmail: z.boolean(),
  /** From prepareBulkSend, required when sendEmail is true. */
  confirmToken: z.string().max(20_000).optional(),
});

/** Moves candidates to Rejected with a reason. When sendEmail is on, the rejection email is queued (default 24 h delay) and can be undone. */
export async function rejectApplications(input: z.input<typeof rejectInput>): Promise<ActionResult<{ rejected: number; batchId: string | null; queued: number; sendAfter: string | null }>> {
  try {
    const p = rejectInput.safeParse(input);
    if (!p.success) return fromZodError(p.error);
    const { ids, reason, sendEmail, confirmToken } = p.data;
    const c = await ctx();
    const apps = await loadApps(c, ids);
    for (const oid of new Set(apps.map((a) => a.opening_id))) await gate(c, 'hiring.move', oid);
    let batchId: string | null = null;
    let queued = 0;
    let sendAfter: string | null = null;
    if (sendEmail) {
      if (!confirmToken) return fail('Review the recipients first, then confirm.');
      const r = await confirmWithToken(c, confirmToken, { allowRejected: true, expectIds: ids });
      batchId = r.batchId;
      queued = r.queued;
      sendAfter = r.sendAfter;
    } else {
      batchId = crypto.randomUUID();
    }
    const stagesByOpening = new Map<string, string>();
    for (const oid of new Set(apps.map((a) => a.opening_id))) {
      const { data } = await c.db.from('opening_stages').select('id').eq('opening_id', oid).eq('kind', 'rejected').maybeSingle();
      if (!data) throw new HiringError('This opening has no Rejected stage.');
      stagesByOpening.set(oid, data.id as string);
    }
    const now = new Date().toISOString();
    let rejected = 0;
    for (const a of apps) {
      if (a.status === 'Rejected') continue;
      const to = stagesByOpening.get(a.opening_id)!;
      const { error } = await c.db.from('applications').update({ stage_id: to, status: 'Rejected', reject_reason: reason, rejected_at: now, stage_entered_at: now }).eq('id', a.id);
      if (error) throw new HiringError('Could not reject a candidate. Check that you may move candidates on this opening.');
      await logEvent(c, a.id, 'stage_change', { from: a.stage_id, to, payload: { reason, batch_id: batchId, prev_status: a.status, prev_stage: a.stage_id } });
      rejected += 1;
    }
    return ok({ rejected, batchId, queued, sendAfter });
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Restores candidates rejected in a batch and cancels rejection emails that have not gone out yet. */
export async function undoReject(batchId: string): Promise<ActionResult<{ restored: number; cancelled: number; alreadySent: number }>> {
  try {
    if (!uuid.safeParse(batchId).success) return fail('Bad request.');
    const c = await ctx();
    const { data: evs } = await c.db.from('application_events').select('application_id, from_stage, payload').eq('kind', 'stage_change').contains('payload', { batch_id: batchId });
    const events = (evs ?? []) as { application_id: string; from_stage: string | null; payload: { prev_status?: string; prev_stage?: string } }[];
    if (!events.length) return fail('Nothing to undo for that rejection.');
    const apps = await loadApps(c, events.map((e) => e.application_id));
    for (const oid of new Set(apps.map((a) => a.opening_id))) await gate(c, 'hiring.move', oid);
    let cancelled = 0;
    let alreadySent = 0;
    const { data: sends } = await c.adb.from('email_sends').select('id, status').eq('batch_id', batchId);
    for (const s of (sends ?? []) as { id: string; status: string }[]) {
      if (s.status === 'Queued') {
        await c.adb.from('email_sends').update({ status: 'Cancelled' }).eq('id', s.id).eq('status', 'Queued');
        cancelled += 1;
      } else if (s.status !== 'Cancelled') alreadySent += 1;
    }
    let restored = 0;
    const now = new Date().toISOString();
    for (const e of events) {
      const prev = e.payload?.prev_stage ?? e.from_stage;
      if (!prev) continue;
      await c.db.from('applications').update({ stage_id: prev, status: e.payload?.prev_status ?? 'Active', reject_reason: null, rejected_at: null, stage_entered_at: now }).eq('id', e.application_id).eq('status', 'Rejected');
      await logEvent(c, e.application_id, 'stage_change', { from: null, to: prev, payload: { undo_of: batchId } });
      restored += 1;
    }
    return ok({ restored, cancelled, alreadySent });
  } catch (err) {
    return fromUnknownError(err);
  }
}
