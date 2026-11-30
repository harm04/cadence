/**
 * Creates the 8 Cadence team accounts (Supabase Auth email + password) and
 * their users_profile rows from supabase/seed-data/cadence_seed_sanitized.json.
 *
 * Emails and passwords are NEVER stored in this repo. For each member the
 * script reads, in order:
 *   CADENCE_EMAIL_<SHORTNAME>     for example CADENCE_EMAIL_ADMIN
 *   CADENCE_PASSWORD_<SHORTNAME>  optional; if missing you are asked, and an
 *                                 empty answer generates a 12 character password
 * Missing emails are asked for in the terminal.
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and
 * PASSWORD_DISPLAY_KEY (read from .env.local if present).
 *
 *   npm run db:users
 *
 * Safe to re-run: existing accounts keep their id; the password is updated
 * only when you provide one.
 */
import { randomInt } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { AVATAR_COLORS, loadSeed, weeklyTabFor, initialSortOrder } from './seed-schema';
import type { Database } from '../lib/supabase/types';

try {
  process.loadEnvFile('.env.local');
} catch {
  // No .env.local: rely on the shell environment.
}

const PASSWORD_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

export function generatePassword(length = 12): string {
  let out = '';
  for (let i = 0; i < length; i += 1) out += PASSWORD_CHARS[randomInt(PASSWORD_CHARS.length)];
  return out;
}

const envSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),
  PASSWORD_DISPLAY_KEY: z.string().min(16),
});

async function main(): Promise<void> {
  const env = envSchema.safeParse(process.env);
  if (!env.success) {
    const missing = env.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Set ${missing} in .env.local first (see .env.example).`);
  }
  const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: serviceKey, PASSWORD_DISPLAY_KEY: displayKey } = env.data;
  const supabase = createClient<Database>(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const seed = loadSeed();
  const rl = createInterface({ input: stdin, output: stdout });
  const emailSchema = z.string().trim().toLowerCase().email();
  const generated: Array<{ name: string; email: string; password: string }> = [];

  // Existing auth users, so re-runs update instead of failing.
  const existing = new Map<string, string>();
  for (let page = 1; ; page += 1) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    for (const u of data.users) if (u.email) existing.set(u.email.toLowerCase(), u.id);
    if (data.users.length < 200) break;
  }

  try {
    for (const member of seed.users_profile) {
      const key = member.short_name.toUpperCase().replace(/[^A-Z0-9]/g, '_');
      let email = process.env[`CADENCE_EMAIL_${key}`] ?? '';
      while (!emailSchema.safeParse(email).success) {
        email = await rl.question(`Work email for ${member.name}: `);
      }
      email = emailSchema.parse(email);

      let password = process.env[`CADENCE_PASSWORD_${key}`] ?? '';
      if (!password && !existing.has(email)) {
        password = (await rl.question(`Password for ${member.name} (min 8, Enter to generate): `)).trim();
        if (!password) {
          password = generatePassword();
          generated.push({ name: member.name, email, password });
        }
      }
      if (password && password.length < 8) throw new Error(`Password for ${member.name} needs at least 8 characters.`);

      let userId = existing.get(email);
      if (userId) {
        if (password) {
          const { error } = await supabase.auth.admin.updateUserById(userId, { password });
          if (error) throw error;
        }
      } else {
        const { data, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
        if (error || !data.user) throw error ?? new Error(`Could not create ${email}`);
        userId = data.user.id;
      }

      const { error: profileError } = await supabase.from('users_profile').upsert(
        {
          id: userId,
          name: member.name,
          short_name: member.short_name,
          role: member.role,
          function: member.function,
          work_email: email,
          is_lead: member.is_lead,
          can_edit_weekly_links: member.can_edit_weekly_links,
          weekly_tab: weeklyTabFor(seed, member.short_name),
          avatar_color: AVATAR_COLORS[member.short_name] ?? null,
          sort_order: initialSortOrder(seed, member.short_name),
          is_active: true,
        },
        { onConflict: 'id' },
      );
      if (profileError) throw profileError;

      if (password) {
        const { error } = await supabase.rpc('admin_set_password_display', {
          p_user_id: userId,
          p_password: password,
          p_key: displayKey,
        });
        if (error) throw error;
      }
      stdout.write(`Ready: ${member.name} (${member.role}) ${email}\n`);
    }
  } finally {
    rl.close();
  }

  if (generated.length) {
    stdout.write('\nGenerated passwords (shown once, also visible to Admins in Manage > Team):\n');
    for (const g of generated) stdout.write(`  ${g.name.padEnd(12)} ${g.email.padEnd(32)} ${g.password}\n`);
  }
  stdout.write('\nDone. Next: run supabase/seed.sql in the Supabase SQL editor.\n');
}

if (process.argv[1] && /create-users\.ts$/.test(process.argv[1])) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
