/** Which Slack messages Cadence may post (round 12). Pure, so it is easy to test. */
export type SlackKind = 'due_reminder' | 'carry_over' | 'health';

export interface SlackSettings {
  enabled: boolean;
  dueReminder: boolean;
  carryOver: boolean;
  health: boolean;
}

export const SLACK_ALL_ON: SlackSettings = { enabled: true, dueReminder: true, carryOver: true, health: true };

/** app_settings columns, in the order the UI shows them. A missing row, null or missing column counts as ON. */
export const SLACK_COLUMNS = 'slack_enabled, slack_due_reminder_enabled, slack_carry_over_enabled, slack_health_enabled';

const on = (v: unknown) => v !== false;

export function slackSettingsFromRow(row: Record<string, unknown> | null | undefined): SlackSettings {
  if (!row) return { ...SLACK_ALL_ON };
  return {
    enabled: on(row.slack_enabled),
    dueReminder: on(row.slack_due_reminder_enabled),
    carryOver: on(row.slack_carry_over_enabled),
    health: on(row.slack_health_enabled),
  };
}

/** True only when the master switch and the switch for this kind are both on. */
export function slackAllowedFrom(s: SlackSettings, kind: SlackKind): boolean {
  if (!s.enabled) return false;
  return kind === 'due_reminder' ? s.dueReminder : kind === 'carry_over' ? s.carryOver : s.health;
}
