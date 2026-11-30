import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Reads .env.local once so tests use the same seeded accounts as `npm run db:users`. */
function loadEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    for (const line of readFileSync(join(__dirname, '..', '.env.local'), 'utf8').split('\n')) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (m) out[m[1]!] = m[2]!.replace(/^"(.*)"$/, '$1');
    }
  } catch {
    // No .env.local: rely on the process environment.
  }
  return { ...out, ...(process.env as Record<string, string>) };
}

export const env = loadEnv();

export type Who = 'admin' | 'lead' | 'member';

/** admin = the seeded Admin, lead = Member 1 (a Lead), member = Member 5 (not a Lead, some clients). */
export const ACCOUNTS: Record<Who, { email: string; password: string }> = {
  admin: { email: env.CADENCE_EMAIL_ADMIN ?? '', password: env.CADENCE_PASSWORD_ADMIN ?? '' },
  lead: { email: env.CADENCE_EMAIL_MEMBER_1 ?? '', password: env.CADENCE_PASSWORD_MEMBER_1 ?? '' },
  member: { email: env.CADENCE_EMAIL_MEMBER_5 ?? '', password: env.CADENCE_PASSWORD_MEMBER_5 ?? '' },
};

export const DATABASE_URL = env.E2E_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

export const authFile = (who: Who) => join(__dirname, '.auth', `${who}.json`);
