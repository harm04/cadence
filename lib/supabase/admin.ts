import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { requirePublicEnv } from '@/lib/env';
import { getServiceRoleKey } from '@/lib/env.server';
import type { Database } from './types';

/**
 * Service role client. Bypasses RLS, so use it only in server code AFTER
 * lib/auth/permissions.ts has approved the action (for example changing a
 * password with auth.admin, scheduled jobs, or the client portal).
 */
export function createAdminClient() {
  const env = requirePublicEnv();
  return createClient<Database>(env.supabaseUrl, getServiceRoleKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
