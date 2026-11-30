'use server';

import { z } from 'zod';
import { assertCan } from '@/lib/auth/permissions';
import { acceptDraft, LONG_DASH, runChecks, templateMessage, weekRangeLabel, type WeeklyCheck } from '@/lib/domain/weeklyMessage';
import { chat } from '@/lib/pilot/llm';
import { client360Schema, messagesOverviewSchema, weeklyFactsSchema, type Client360, type MessagesOverview } from '@/lib/reports/schema';
import { getResendFrom, getSecret } from '@/lib/settings';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import type { Json } from '@/lib/supabase/types';
import { dbError, requireStaffAction } from './shared';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from './result';

/**
 * Client 360, Client reports and Weekly Messages (spec 3.6, 3.7, 7).
 * Viewing is for all staff; uploads, status, hiding and messages are Admin only.
 */

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const REPORT_TYPES = ['Monthly SEO report', 'Monthly SEO + GBP', 'GBP insights', 'Website audit'] as const;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export async function loadClient360(input: { clientId: string }): Promise<ActionResult<Client360>> {
  try {
    const parsed = z.object({ clientId: uuid }).safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'clients.view');
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('client_360', { p_client_id: parsed.data.clientId });
    if (error) return dbError(error);
    if (!data) return fail('That client was removed.');
    return ok(client360Schema.parse(data));
  } catch (err) {
    return fromUnknownError(err);
  }
}

// ---------------------------------------------------------------- monthly reports

const uploadInput = z
  .object({
    clientId: uuid,
    month: z.string().regex(/^\d{4}-\d{2}$/, 'Pick a month.'),
    reportType: z.enum(REPORT_TYPES),
    /** Path inside the client-reports bucket, uploaded by the browser with the Admin's session. */
    storagePath: z
      .string()
      .regex(/^PXL-\d{3}\/\d{4}-\d{2}\/[0-9a-f-]{36}\.pdf$/)
      .nullable(),
    fileName: z.string().trim().max(200).nullable(),
    driveUrl: z
      .string()
      .trim()
      .max(2000)
      .nullable()
      .refine(
        (v) => v === null || v === '' || /^https:\/\/(drive|docs)\.google\.com\//.test(v),
        'Paste a Google Drive link (https://drive.google.com/...).',
      ),
    hidden: z.boolean(),
  })
  .refine((v) => v.storagePath || v.driveUrl, { message: 'Add a PDF or a Google Drive link', path: ['file'] });

export async function saveReport(input: z.input<typeof uploadInput>): Promise<ActionResult<{ id: string }>> {
  try {
    const parsed = uploadInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'reports.manage');
    const supabase = await createClient();
    const d = parsed.data;
    // The client lookup and the check that the PDF landed run together.
    const folder = d.storagePath ? d.storagePath.split('/').slice(0, 2).join('/') : null;
    const [{ data: client }, listed] = await Promise.all([
      supabase.from('clients').select('id, client_code').eq('id', d.clientId).maybeSingle(),
      d.storagePath && folder
        ? supabase.storage.from('client-reports').list(folder, { search: d.storagePath.split('/')[2] })
        : Promise.resolve(null),
    ]);
    if (!client) return fail('That client was removed.');
    if (d.storagePath) {
      if (!d.storagePath.startsWith(`${client.client_code}/${d.month}/`))
        return fail('The file was uploaded for a different client or month. Try again.');
      if (!listed?.data?.length) return fail('The PDF did not finish uploading. Try again.');
    }
    const [y, m] = d.month.split('-').map(Number) as [number, number];
    const { data, error } = await supabase
      .from('client_reports')
      .insert({
        client_id: client.id,
        month_label: `${MONTHS[m - 1]} ${y}`,
        month_date: `${d.month}-01`,
        report_type: d.reportType,
        storage_path: d.storagePath ? `client-reports/${d.storagePath}` : null,
        file_name: d.storagePath ? (d.fileName ?? 'report.pdf') : null,
        file_url: d.storagePath ? null : d.driveUrl,
        status: 'Ready',
        hidden_from_client: d.hidden,
        uploaded_by: user.id,
      })
      .select('id')
      .single();
    if (error) return dbError(error);
    return ok({ id: data.id });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const statusInput = z.object({ id: uuid, status: z.enum(['Preparing', 'Ready', 'Sent']) });

export async function setReportStatus(input: z.input<typeof statusInput>): Promise<ActionResult<undefined>> {
  try {
    const parsed = statusInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'reports.manage');
    const supabase = await createClient();
    const { data, error } = await supabase
      .from('client_reports')
      .update({ status: parsed.data.status })
      .eq('id', parsed.data.id)
      .select('id');
    if (error) return dbError(error);
    if (!data?.length) return fail('That report was removed.');
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const hideInput = z.object({ id: uuid, hidden: z.boolean() });

export async function setReportHidden(input: z.input<typeof hideInput>): Promise<ActionResult<undefined>> {
  try {
    const parsed = hideInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'reports.manage');
    const supabase = await createClient();
    const { data, error } = await supabase
      .from('client_reports')
      .update({ hidden_from_client: parsed.data.hidden })
      .eq('id', parsed.data.id)
      .select('id');
    if (error) return dbError(error);
    if (!data?.length) return fail('That report was removed.');
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

/**
 * Delete a report (QA item 33): Admin or Lead. The row goes first, so the
 * portal stops listing it at once, then the stored PDF is removed.
 */
export async function deleteReport(input: { id: string }): Promise<ActionResult<{ fileRemoved: boolean }>> {
  try {
    const parsed = z.object({ id: uuid }).safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'reports.delete');
    const supabase = await createClient();
    const { data, error } = await supabase.from('client_reports').delete().eq('id', parsed.data.id).select('storage_path');
    if (error) return dbError(error);
    if (!data?.length) return fail('That report was already removed.');
    const path = data[0]?.storage_path?.replace(/^client-reports\//, '');
    if (!path) return ok({ fileRemoved: true });
    const { error: rmError } = await supabase.storage.from('client-reports').remove([path]);
    return ok({ fileRemoved: !rmError });
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** A 1-hour signed link to an uploaded PDF (spec 5.4). */
export async function reportLink(input: { id: string }): Promise<ActionResult<{ url: string }>> {
  try {
    const parsed = z.object({ id: uuid }).safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'reports.view');
    const supabase = await createClient();
    const { data: r } = await supabase.from('client_reports').select('storage_path, file_url').eq('id', parsed.data.id).maybeSingle();
    if (!r) return fail('That report was removed.');
    if (r.file_url) return ok({ url: r.file_url });
    if (!r.storage_path) return fail('This report has no file.');
    const { data, error } = await supabase.storage
      .from('client-reports')
      .createSignedUrl(r.storage_path.replace(/^client-reports\//, ''), 3600);
    if (error || !data) return fail('Could not open the PDF. Try again.');
    return ok({ url: data.signedUrl });
  } catch (err) {
    return fromUnknownError(err);
  }
}

// ---------------------------------------------------------------- weekly messages

export async function loadMessagesOverview(input: { weekStart: string }): Promise<ActionResult<MessagesOverview>> {
  try {
    const parsed = z.object({ weekStart: isoDate }).safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'reports.view');
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('weekly_messages_overview', { p_week_start: parsed.data.weekStart });
    if (error) return dbError(error);
    return ok(messagesOverviewSchema.parse(data));
  } catch (err) {
    return fromUnknownError(err);
  }
}

export interface WeeklyMessageView {
  id: string;
  body: string;
  status: string;
  checks: WeeklyCheck[];
  model: string | null;
  sentAt: string | null;
  range: string;
}

const msgInput = z.object({ clientId: uuid, weekStart: isoDate });

export async function getWeeklyMessage(input: z.input<typeof msgInput>): Promise<ActionResult<WeeklyMessageView | null>> {
  try {
    const parsed = msgInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'reports.view');
    const supabase = await createClient();
    const { data } = await supabase
      .from('weekly_messages')
      .select('id, body, status, checks, model, sent_at, week_start')
      .eq('client_id', parsed.data.clientId)
      .eq('week_start', parsed.data.weekStart)
      .maybeSingle();
    if (!data) return ok(null);
    const checks = (data.checks as { checks?: WeeklyCheck[] } | null)?.checks ?? [];
    const end = new Date(Date.parse(`${data.week_start}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
    return ok({
      id: data.id,
      body: data.body,
      status: data.status,
      checks,
      model: data.model,
      sentAt: data.sent_at,
      range: weekRangeLabel(data.week_start, end),
    });
  } catch (err) {
    return fromUnknownError(err);
  }
}

/**
 * "Generate with Pilot": runs the four checks from the database, asks the model
 * to write in the exact format using only those facts, and keeps the
 * deterministic template when the model is unavailable or strays.
 */
export async function generateWeeklyMessage(input: z.input<typeof msgInput>): Promise<ActionResult<WeeklyMessageView>> {
  try {
    const parsed = msgInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'weeklyMessages.generate');
    const supabase = await createClient();
    const { data: raw, error } = await supabase.rpc('weekly_message_facts', {
      p_client_id: parsed.data.clientId,
      p_week_start: parsed.data.weekStart,
    });
    if (error) return dbError(error);
    if (!raw) return fail('That client was removed.');
    const facts = weeklyFactsSchema.parse(raw);
    const checks = runChecks(facts);
    const template = templateMessage(facts, checks);

    let body = template;
    let model: string | null = 'template';
    if (checks.tasks.length > 0) {
      try {
        const res = await chat(
          [
            {
              role: 'system',
              content:
                'You write short weekly client updates for Pixelizt, a digital marketing agency. Use ONLY the facts given. ' +
                'Never add tasks, numbers, dates or claims that are not in the facts. Keep the exact layout of the template: same first line, ' +
                'same intro line, one bullet per completed task starting with "• ", the report bullet only if given, the same closing lines. ' +
                'You may make each bullet a little friendlier (for example "Image Submission completed on Pinterest and Flickr" is NOT allowed ' +
                'unless the fact says so). Plain words. No emoji. Never use an en dash or em dash. Reply with the message only.',
            },
            {
              role: 'user',
              content: `Facts:\n${JSON.stringify({ client: facts.client.name, week: weekRangeLabel(facts.weekStart, facts.weekEnd), completed: checks.tasks, report: checks.reportLine })}\n\nTemplate:\n${template}`,
            },
          ],
          { temperature: 0.3, maxTokens: 500 },
        );
        const accepted = res.message.content ? acceptDraft(res.message.content, facts, checks) : null;
        if (accepted) {
          body = accepted;
          model = res.model;
        }
      } catch {
        // Model unavailable: the template is the answer (spec 7).
      }
    }

    const { data: saved, error: saveError } = await supabase
      .from('weekly_messages')
      .upsert(
        {
          client_id: facts.client.id,
          week_start: facts.weekStart,
          checks: JSON.parse(
            JSON.stringify({ checks: checks.checks, goodLinks: checks.goodLinks, badLinks: checks.badLinks, tasks: checks.tasks }),
          ) as Json,
          body,
          status: 'Draft ready',
          generated_by: user.id,
          model,
          sent_at: null,
        },
        { onConflict: 'client_id,week_start' },
      )
      .select('id')
      .single();
    if (saveError) return dbError(saveError);
    return ok({
      id: saved.id,
      body,
      status: 'Draft ready',
      checks: checks.checks,
      model,
      sentAt: null,
      range: weekRangeLabel(facts.weekStart, facts.weekEnd),
    });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const editInput = z.object({ id: uuid, body: z.string().trim().min(20, 'The message is too short.').max(4000) });

export async function saveWeeklyMessage(input: z.input<typeof editInput>): Promise<ActionResult<undefined>> {
  try {
    const parsed = editInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'weeklyMessages.generate');
    if (LONG_DASH.test(parsed.data.body)) return fail('Use a plain hyphen instead of an en dash or em dash.');
    const supabase = await createClient();
    const { data, error } = await supabase.from('weekly_messages').update({ body: parsed.data.body }).eq('id', parsed.data.id).select('id');
    if (error) return dbError(error);
    if (!data?.length) return fail('That message was removed.');
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

/**
 * "Send to client": emails the message to the client's portal email with
 * Resend when one is set, then marks it Sent (it also shows in the portal).
 */
export async function sendWeeklyMessage(input: { id: string }): Promise<ActionResult<{ emailed: boolean }>> {
  try {
    const parsed = z.object({ id: uuid }).safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'weeklyMessages.send');
    const supabase = await createClient();
    const { data: m } = await supabase
      .from('weekly_messages')
      .select('id, body, client_id, week_start')
      .eq('id', parsed.data.id)
      .maybeSingle();
    if (!m) return fail('That message was removed.');
    const { data: client } = await supabase.from('clients').select('name, portal_email').eq('id', m.client_id).maybeSingle();

    let emailed = false;
    const to = client?.portal_email;
    if (to) {
      const [{ value: key }, from] = await Promise.all([getSecret('resend'), getResendFrom()]);
      if (key && from) {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from, to: [to], subject: `Your weekly update from Pixelizt`, text: m.body }),
          signal: AbortSignal.timeout(10_000),
        }).catch(() => null);
        if (!res || !res.ok) return fail('The email could not be sent. Nothing was marked as sent. Check the Resend key in Manage.');
        emailed = true;
      }
    }
    const { error } = await supabase.from('weekly_messages').update({ status: 'Sent', sent_at: new Date().toISOString() }).eq('id', m.id);
    if (error) return dbError(error);
    await createAdminClient()
      .from('activity_log')
      .insert({
        actor_id: user.id,
        entity_type: 'weekly_messages',
        entity_id: m.id,
        action: 'weekly_message_sent',
        message: emailed ? `Emailed to ${to}` : 'Marked as sent (no portal email or Resend key)',
      });
    return ok({ emailed });
  } catch (err) {
    return fromUnknownError(err);
  }
}
