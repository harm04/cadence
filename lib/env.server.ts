import 'server-only';
import { z } from 'zod';

/** Server-only secrets. Import this file only from server code. */
const serverSchema = z.object({
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  PASSWORD_DISPLAY_KEY: z.string().min(16, 'PASSWORD_DISPLAY_KEY needs at least 16 characters'),
  SETTINGS_ENCRYPTION_KEY: z.string().min(16, 'SETTINGS_ENCRYPTION_KEY needs at least 16 characters'),
  RESEND_API_KEY: z.string().optional().default(''),
  RESEND_FROM_EMAIL: z.string().optional().default(''),
  GROQ_API_KEY: z.string().optional().default(''),
  GEMINI_API_KEY: z.string().optional().default(''),
  SLACK_WEBHOOK_URL: z.string().optional().default(''),
  CRON_SECRET: z.string().min(16, 'CRON_SECRET needs at least 16 characters'),
  APP_URL: z.string().url(),
});

export type ServerEnv = z.infer<typeof serverSchema>;

let cached: ServerEnv | null = null;

export function getServerEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = serverSchema.safeParse(process.env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Server environment is incomplete: ${fields}. See .env.example and the README.`);
  }
  cached = parsed.data;
  return cached;
}

/** Only the service role key, for code paths that need nothing else. */
export function getServiceRoleKey(): string {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set. See .env.example.');
  return key;
}
