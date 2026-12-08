import 'server-only';
import { createHash } from 'node:crypto';
import { chunk, gate, settings, type Ctx } from './common';
import { HiringError } from '@/lib/hiring/errors';
import { dispatchQueued } from '@/lib/hiring/queue';
import { loadBrand } from '@/lib/hiring/brand';
import type { ComposeTemplate } from '@/lib/hiring/compose';
import { planRecipients, type ExcludedRecipient, type PlannedRecipient, type RecipientInput } from '@/lib/hiring/recipients';
import { loadSender, type SenderRow } from '@/lib/hiring/sender';
import { assertSenderVerified } from '@/lib/hiring/senderGate';
import { signConfirm, verifyConfirm, type ConfirmPayload } from '@/lib/hiring/tokens';

export interface PrepareInput {
  applicationIds: string[];
  templateId?: string | null;
  subject?: string;
  body?: string;
  sendAfterHours?: number;
}

export interface Prepared {
  from: string;
  replyTo: string | null;
  sendAfterHours: number;
  recipients: { applicationId: string; name: string; to: string; subject: string }[];
  excluded: ExcludedRecipient[];
  previews: PlannedRecipient[];
  confirmToken: string;
}

/** What the confirm token vouches for: the exact subject, text and HTML each recipient gets. */
export function contentHash(send: readonly PlannedRecipient[]): string {
  const rows = [...send].sort((a, b) => a.applicationId.localeCompare(b.applicationId)).map((r) => [r.applicationId, r.to, r.subject, r.body, r.html]);
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

export const fromLine = (s: SenderRow) => (s.from_name ? `${s.from_name} <${s.from_email}>` : String(s.from_email));

export function whenText(startsAt: string, tz: string): string {
  try {
    return new Intl.DateTimeFormat('en-IN', { dateStyle: 'full', timeStyle: 'short', timeZone: tz }).format(new Date(startsAt)) + ` (${tz})`;
  } catch {
    return startsAt;
  }
}

async function loadRecipients(c: Ctx, ids: string[]): Promise<{ inputs: RecipientInput[]; openings: Set<string> }> {
  const inputs: RecipientInput[] = [];
  const openings = new Set<string>();
  for (const part of chunk(ids, 200)) {
    const { data } = await c.db.from('applications').select('id, status, opening_id, candidates(full_name, email, tags), job_openings(title)').in('id', part);
    const rows = (data ?? []) as unknown as { id: string; status: string; opening_id: string; candidates: { full_name: string; email: string | null; tags: string[] }; job_openings: { title: string } }[];
    const { data: ivs } = await c.db
      .from('interviews')
      .select('application_id, starts_at, timezone, location_or_link, opening_stages(name)')
      .in('application_id', part)
      .in('status', ['Scheduled', 'Rescheduled'])
      .gte('starts_at', new Date().toISOString())
      .order('starts_at');
    const next = new Map<string, { starts_at: string; timezone: string; location_or_link: string | null; opening_stages: { name: string } | null }>();
    for (const i of (ivs ?? []) as unknown as { application_id: string; starts_at: string; timezone: string; location_or_link: string | null; opening_stages: { name: string } | null }[]) if (!next.has(i.application_id)) next.set(i.application_id, i);
    for (const r of rows) {
      openings.add(r.opening_id);
      const iv = next.get(r.id);
      inputs.push({
        applicationId: r.id,
        candidateName: r.candidates.full_name,
        email: r.candidates.email,
        tags: r.candidates.tags ?? [],
        status: r.status,
        openingTitle: r.job_openings.title,
        interviewRound: iv?.opening_stages?.name ?? null,
        interviewAt: iv ? whenText(iv.starts_at, iv.timezone) : null,
        interviewLink: iv?.location_or_link ?? null,
      });
    }
  }
  if (new Set(inputs.map((i) => i.applicationId)).size !== new Set(ids).size) throw new HiringError('One of those candidates was not found or you do not have access.');
  return { inputs, openings };
}

async function resolveContent(c: Ctx, i: Pick<PrepareInput, 'templateId' | 'subject' | 'body'>): Promise<ComposeTemplate> {
  let subject = i.subject;
  let body = i.body;
  let heading: string | null = null;
  let button_label: string | null = null;
  let button_link: string | null = null;
  if (i.templateId) {
    const { data } = await c.db.from('email_templates').select('subject, body, heading, button_label, button_link').eq('id', i.templateId).maybeSingle();
    if (!data) throw new HiringError('That template was not found.');
    subject = subject ?? data.subject;
    body = body ?? data.body;
    heading = data.heading ?? null;
    button_label = data.button_label ?? null;
    button_link = data.button_link ?? null;
  }
  if (!subject?.trim() || !body?.trim()) throw new HiringError('Add a subject and a message.');
  return { subject, body, heading, button_label, button_link };
}

export async function prepareCore(c: Ctx, input: PrepareInput, opts: { allowRejected?: boolean } = {}): Promise<Prepared> {
  const ids = [...new Set(input.applicationIds)];
  if (!ids.length) throw new HiringError('Pick at least one candidate.');
  if (ids.length > 500) throw new HiringError('Send to at most 500 candidates at a time.');
  const sender = await loadSender(c.adb);
  assertSenderVerified(sender);
  const { inputs, openings } = await loadRecipients(c, ids);
  for (const oid of openings) await gate(c, 'hiring.email', oid);
  const tpl = await resolveContent(c, input);
  const st = await settings(c.adb);
  const brand = await loadBrand(c.adb);
  const plan = planRecipients(inputs, tpl, { companyName: st.company_name, senderName: sender.from_name || st.company_name, brand }, opts);
  const hours = Math.max(0, Math.min(168, Math.floor(input.sendAfterHours ?? 0)));
  const payload: ConfirmPayload = {
    userId: c.user.id,
    from: fromLine(sender),
    replyTo: sender.reply_to,
    templateId: input.templateId ?? null,
    subject: tpl.subject,
    body: tpl.body,
    heading: tpl.heading ?? null,
    buttonLabel: tpl.button_label ?? null,
    buttonLink: tpl.button_link ?? null,
    contentHash: contentHash(plan.send),
    applicationIds: ids,
    sendAfterHours: hours,
    exp: Date.now() + 30 * 60_000,
  };
  return {
    from: payload.from,
    replyTo: payload.replyTo,
    sendAfterHours: hours,
    recipients: plan.send.map(({ applicationId, name, to, subject: s }) => ({ applicationId, name, to, subject: s })),
    excluded: plan.excluded,
    previews: plan.send,
    confirmToken: signConfirm(payload),
  };
}

const batchIdOf = (token: string) => {
  const h = createHash('sha256').update(token).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

/** Sends what the preview showed, only if nothing changed since: same user, sender, content and candidates. */
export async function confirmWithToken(
  c: Ctx,
  token: string,
  opts: { allowRejected?: boolean; expectIds?: string[] } = {},
): Promise<{ batchId: string; queued: number; sentNow: number; excluded: ExcludedRecipient[]; sendAfter: string | null }> {
  const p = verifyConfirm(token);
  if (!p || p.userId !== c.user.id) throw new HiringError('This preview expired or changed. Review the recipients again.');
  if (opts.expectIds && [...new Set(opts.expectIds)].sort().join() !== [...new Set(p.applicationIds)].sort().join()) throw new HiringError('The candidates changed since the preview. Review the recipients again.');
  const sender = await loadSender(c.adb);
  assertSenderVerified(sender);
  if (fromLine(sender) !== p.from || (sender.reply_to ?? null) !== p.replyTo) throw new HiringError('The hiring sender changed since the preview. Review the recipients again.');
  const batchId = batchIdOf(token);
  const { count } = await c.adb.from('email_sends').select('id', { count: 'exact', head: true }).eq('batch_id', batchId);
  if (count) return { batchId, queued: 0, sentNow: 0, excluded: [], sendAfter: null };
  const { inputs, openings } = await loadRecipients(c, p.applicationIds);
  for (const oid of openings) await gate(c, 'hiring.email', oid);
  const st = await settings(c.adb);
  const brand = await loadBrand(c.adb);
  const plan = planRecipients(inputs, { subject: p.subject, body: p.body, heading: p.heading, button_label: p.buttonLabel, button_link: p.buttonLink }, { companyName: st.company_name, senderName: sender.from_name || st.company_name, brand }, { allowRejected: opts.allowRejected });
  if (contentHash(plan.send) !== p.contentHash) throw new HiringError('The emails changed since the preview. Review the recipients again.');
  const now = new Date();
  const sendAfter = p.sendAfterHours > 0 ? new Date(now.getTime() + p.sendAfterHours * 3_600_000).toISOString() : null;
  const ids: string[] = [];
  for (const part of chunk(plan.send, 50)) {
    const rows = part.map((r) => ({
      batch_id: batchId,
      application_id: r.applicationId,
      template_id: p.templateId,
      from_email: p.from,
      to_email: r.to,
      subject: r.subject,
      body_rendered: r.body,
      body_html: r.html,
      status: 'Queued',
      send_after: sendAfter,
      sent_by: c.user.id,
      confirmed_at: now.toISOString(),
    }));
    const { data, error } = await c.adb.from('email_sends').insert(rows).select('id');
    if (error) throw new HiringError('Could not queue the emails. Nothing was sent.');
    ids.push(...((data ?? []) as { id: string }[]).map((d) => d.id));
    await c.adb.from('application_events').insert(part.map((r) => ({ application_id: r.applicationId, kind: 'email', payload: { subject: r.subject, batch_id: batchId }, actor_id: c.user.id })));
  }
  let sentNow = 0;
  if (!sendAfter && ids.length) sentNow = (await dispatchQueued(c.adb, { ids })).sent;
  return { batchId, queued: ids.length, sentNow, excluded: plan.excluded, sendAfter };
}
