/**
 * Public environment (safe in the browser). Server secrets live in lib/env.server.ts.
 * Returns null instead of throwing so a fresh checkout without .env.local
 * shows a clear "not configured" message instead of crashing.
 */
export interface PublicEnv {
  supabaseUrl: string;
  supabaseAnonKey: string;
}

export function getPublicEnv(): PublicEnv | null {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
  if (!supabaseUrl || !supabaseAnonKey) return null;
  return { supabaseUrl, supabaseAnonKey };
}

export function requirePublicEnv(): PublicEnv {
  const env = getPublicEnv();
  if (!env) {
    throw new Error(
      'Supabase is not configured. Copy .env.example to .env.local and set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.',
    );
  }
  return env;
}
