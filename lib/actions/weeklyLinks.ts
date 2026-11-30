'use server';

import { z } from 'zod';
import { assertCan } from '@/lib/auth/permissions';
import { todayIst } from '@/lib/domain/dates';
import { createClient } from '@/lib/supabase/server';
import { CLIENT_TYPES, nextWeekBlock } from '@/lib/weekly/model';
import { dbError, requireStaffAction } from './shared';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from './result';

/**
 * Weekly links (spec 3.4). Admins and people with can_edit_weekly_links
 * (a lead with Weekly links access) edit; RLS checks can_edit_weekly_links() again.
 */

const uuid = z.string().uuid();
const clientType = z.enum(CLIENT_TYPES);

export interface WeeklyLinkBlock {
  id: string;
  label: string;
  start: string;
  end: string;
  rows: Array<{ id: string; clientType: string; task: string; platforms: string; keywords: string; topics: string }>;
}

export async function loadWeeklyLinks(): Promise<ActionResult<WeeklyLinkBlock[]>> {
  try {
    const user = await requireStaffAction();
    assertCan(user, 'weeklyLinks.view');
    const supabase = await createClient();
    const [{ data: weeks, error }, { data: rows, error: e2 }] = await Promise.all([
      supabase.from('weekly_link_weeks').select('id, week_label, week_start, week_end').order('week_start', { ascending: false }),
      supabase
        .from('weekly_links')
        .select('id, week_id, client_type, task_name, platforms, keywords, topics, sort_order')
        .order('sort_order'),
    ]);
    if (error) return dbError(error);
    if (e2) return dbError(e2);
    return ok(
      (weeks ?? []).map((w) => ({
        id: w.id,
        label: w.week_label,
        start: w.week_start,
        end: w.week_end,
        rows: (rows ?? [])
          .filter((r) => r.week_id === w.id)
          .map((r) => ({
            id: r.id,
            clientType: r.client_type,
            task: r.task_name,
            platforms: r.platforms ?? '',
            keywords: r.keywords ?? '',
            topics: r.topics ?? '',
          })),
      })),
    );
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** "+ Add this week's": a new block at the top with one empty row. */
/** Adds the next week with one starter row and returns the block, so the page shows it at once (QA item 17). */
export async function addThisWeek(): Promise<ActionResult<WeeklyLinkBlock>> {
  try {
    const user = await requireStaffAction();
    assertCan(user, 'weeklyLinks.edit');
    const supabase = await createClient();
    const { data: weeks } = await supabase.from('weekly_link_weeks').select('week_label, week_end');
    const block = nextWeekBlock(
      todayIst(),
      (weeks ?? []).map((w) => ({ label: w.week_label, end: w.week_end })),
    );
    const { data, error } = await supabase
      .from('weekly_link_weeks')
      .insert({ week_label: block.label, week_start: block.start, week_end: block.end, created_by: user.id })
      .select('id')
      .single();
    if (error) return dbError(error);
    const { data: row, error: rowError } = await supabase
      .from('weekly_links')
      .insert({
        week_id: data.id,
        week_label: block.label,
        client_type: 'Restaurant',
        task_name: 'Image Submission',
        sort_order: 1,
        updated_by: user.id,
      })
      .select('id, client_type, task_name')
      .single();
    if (rowError) return dbError(rowError);
    return ok({
      id: data.id,
      label: block.label,
      start: block.start,
      end: block.end,
      rows: [{ id: row.id, clientType: row.client_type, task: row.task_name, platforms: '', keywords: '', topics: '' }],
    });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const addRowInput = z.object({ weekId: uuid });

export async function addWeeklyLinkRow(input: z.input<typeof addRowInput>): Promise<ActionResult<{ id: string }>> {
  try {
    const parsed = addRowInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'weeklyLinks.edit');
    const supabase = await createClient();
    const { data: week } = await supabase.from('weekly_link_weeks').select('id, week_label').eq('id', parsed.data.weekId).maybeSingle();
    if (!week) return fail('That week was removed.');
    const { data: last } = await supabase
      .from('weekly_links')
      .select('sort_order')
      .eq('week_id', week.id)
      .order('sort_order', { ascending: false })
      .limit(1)
      .maybeSingle();
    const { data, error } = await supabase
      .from('weekly_links')
      .insert({
        week_id: week.id,
        week_label: week.week_label,
        client_type: 'Restaurant',
        task_name: 'Image Submission',
        sort_order: Number(last?.sort_order ?? 0) + 1,
        updated_by: user.id,
      })
      .select('id')
      .single();
    if (error) return dbError(error);
    return ok({ id: data.id });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const updateInput = z.discriminatedUnion('field', [
  z.object({ id: uuid, field: z.literal('clientType'), value: clientType }),
  z.object({ id: uuid, field: z.literal('task'), value: z.string().trim().min(1, 'Pick a task.').max(120) }),
  z.object({
    id: uuid,
    field: z.enum(['platforms', 'keywords', 'topics']),
    value: z.string().max(2000, 'Keep it under 2,000 characters.'),
  }),
]);

const COLUMN = { clientType: 'client_type', task: 'task_name', platforms: 'platforms', keywords: 'keywords', topics: 'topics' } as const;

export async function updateWeeklyLinkRow(input: z.input<typeof updateInput>): Promise<ActionResult<undefined>> {
  try {
    const parsed = updateInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'weeklyLinks.edit');
    const supabase = await createClient();
    const { id, field, value } = parsed.data;
    const meta = { updated_by: user.id, updated_at: new Date().toISOString() };
    const patch =
      field === 'clientType'
        ? { ...meta, client_type: parsed.data.value as (typeof CLIENT_TYPES)[number] }
        : field === 'task'
          ? { ...meta, task_name: value }
          : { ...meta, [COLUMN[field]]: value };
    const { data, error } = await supabase.from('weekly_links').update(patch).eq('id', id).select('id');
    if (error) return dbError(error);
    if (!data?.length) return fail('That row was removed.');
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

const idInput = z.object({ id: uuid });

export async function deleteWeeklyLinkRow(input: z.input<typeof idInput>): Promise<ActionResult<undefined>> {
  try {
    const parsed = idInput.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'weeklyLinks.edit');
    const supabase = await createClient();
    const { error } = await supabase.from('weekly_links').delete().eq('id', parsed.data.id);
    if (error) return dbError(error);
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}
