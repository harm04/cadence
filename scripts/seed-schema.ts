import { readFileSync } from 'node:fs';
import { z } from 'zod';

/** Shape of supabase/seed-data/cadence_seed_sanitized.json (validated before use). */
const clientType = z.enum(['Restaurant', 'Clinics', 'E-commerce', 'Salon / Spa', 'Real Estate', 'Other']);

export const seedSchema = z.object({
  _meta: z.object({ counts: z.record(z.string(), z.number()) }).passthrough(),
  users_profile: z.array(
    z.object({
      name: z.string().min(1),
      short_name: z.string().min(1),
      role: z.enum(['admin', 'member']),
      function: z.string().nullable(),
      is_lead: z.boolean(),
      can_edit_weekly_links: z.boolean(),
      work_email: z.null(),
      login_password: z.null(),
      sort_order: z.number(),
    }),
  ),
  clients: z.array(
    z.object({
      client_code: z.string().regex(/^PXL-\d{3}$/),
      name: z.string().min(1),
      client_type: clientType,
      status_new_old: z.enum(['New', 'Old']),
      onboarding_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      portal_email: z.null(),
      sheet_url: z.null(),
      drive_url: z.null(),
      sort_order: z.number(),
    }),
  ),
  client_assignments: z.array(z.object({ short_name: z.string(), client_code: z.string() })),
  phases: z.array(z.object({ phase_seq: z.number().int(), phase_code: z.string(), phase_name: z.string(), task_count: z.number().int() })),
  tasks_master: z.array(
    z.object({
      task_code: z.string().regex(/^TASK-\d{3}$/),
      phase_seq: z.number().int(),
      phase_code: z.string(),
      phase_name: z.string(),
      title: z.string().min(1),
      owner_label: z.string().min(1),
      owner_function: z.string().nullable(),
      when_rule: z.string().min(1),
      offset_days: z.number().int().min(0),
      offset_end_days: z.number().int().min(0),
      client_visible: z.boolean(),
      sort_order: z.number(),
    }),
  ),
  weekly_table_tabs: z.array(z.tuple([z.string(), z.array(z.string())])),
  weekly_links_sample: z.array(
    z.object({
      week_label: z.string(),
      client_type: clientType,
      task_name: z.string(),
      platforms: z.string().nullable(),
      keywords: z.string().nullable(),
      topics: z.string().nullable(),
    }),
  ),
  chat_channels: z.array(
    z.object({
      name: z.string(),
      is_dm: z.boolean(),
      is_group: z.boolean(),
      members: z.union([z.literal('all'), z.array(z.string())]),
    }),
  ),
  playbook_entries: z.array(z.object({ title: z.string(), body: z.string() })),
  rules: z.array(z.object({ title: z.string(), body: z.string() })),
  /** Checklists: one entry per list, one item per line of body. */
  checklists: z.array(z.object({ title: z.string(), body: z.string() })).default([]),
});

export type SeedData = z.infer<typeof seedSchema>;

/**
 * The weekly tab label stored on users_profile.weekly_tab. Null when the
 * member has a tab of their own (label equals short_name); the shared
 * label otherwise, e.g. 'Member 2 / Member 3'.
 */
export function weeklyTabFor(seed: SeedData, shortName: string): string | null {
  const tab = seed.weekly_table_tabs.find(([, members]) => members.includes(shortName));
  if (!tab) return null;
  const [label, members] = tab;
  return members.length === 1 && label === shortName ? null : label;
}

export const DEFAULT_SEED_PATH = 'supabase/seed-data/cadence_seed_sanitized.json';

export function loadSeed(path: string = DEFAULT_SEED_PATH): SeedData {
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
  return seedSchema.parse(raw);
}

/** Owner labels such as "Member 4 / Member 5" or "Member 2, Member 1, Admin" name one or more team members. */
export function parseOwnerLabel(label: string): string[] {
  return label
    .split(/[/,]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** Avatar colours from the approved v4 prototype, keyed by short name. */
export const AVATAR_COLORS: Readonly<Record<string, string>> = {
  Admin: '#5B2EFF',
  'Member 1': '#185ABC',
  'Member 2': '#C2185B',
  'Member 3': '#00838F',
  'Member 4': '#E65100',
  'Member 5': '#137333',
  'Member 6': '#6A1B9A',
  'Member 7': '#BF360C',
};

/**
 * Starting sort order for a person: the v1.01 weekly tab order (spec 3.3),
 * then people in no tab by their seed order. Manage can reorder later.
 */
export function initialSortOrder(seed: SeedData, shortName: string): number {
  const order = seed.weekly_table_tabs.flatMap(([, members]) => members);
  const i = order.indexOf(shortName);
  if (i >= 0) return i + 1;
  const member = seed.users_profile.find((m) => m.short_name === shortName);
  return order.length + (member?.sort_order ?? 0);
}
