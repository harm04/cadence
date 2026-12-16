'use server';

import { z } from 'zod';
import { assertCan } from '@/lib/auth/permissions';
import { createAdminClient } from '@/lib/supabase/admin';
import { SLACK_COLUMNS, slackSettingsFromRow, type SlackSettings } from '@/lib/ops/slack';
import { requireStaffAction } from './shared';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from './result';

const input = z
  .object({ master: z.boolean().optional(), dueReminder: z.boolean().optional(), carryOver: z.boolean().optional(), health: z.boolean().optional() })
  .strict();

/** Admin only (same right as the integration keys). Saves at once; unset fields keep their saved value. */
export async function setSlackNotifications(raw: z.input<typeof input>): Promise<ActionResult<SlackSettings>> {
  try {
    const parsed = input.safeParse(raw);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'settings.manageKeys');
    const d = parsed.data;
    const patch: Record<string, unknown> = { id: 1, updated_by: user.id };
    if (d.master !== undefined) patch.slack_enabled = d.master;
    if (d.dueReminder !== undefined) patch.slack_due_reminder_enabled = d.dueReminder;
    if (d.carryOver !== undefined) patch.slack_carry_over_enabled = d.carryOver;
    if (d.health !== undefined) patch.slack_health_enabled = d.health;
    if (Object.keys(patch).length === 2) return fail('Nothing to change.');
    const admin = createAdminClient();
    const { error } = await admin.from('app_settings').upsert(patch as never, { onConflict: 'id' });
    if (error) return fail('Could not save the Slack setting. Check that migration 009 has been run.');
    const { data } = await admin.from('app_settings').select(SLACK_COLUMNS).eq('id', 1).maybeSingle();
    return ok(slackSettingsFromRow(data as Record<string, unknown> | null));
  } catch (err) {
    return fromUnknownError(err);
  }
}
