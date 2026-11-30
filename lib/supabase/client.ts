'use client';

import { createBrowserClient } from '@supabase/ssr';
import { getPublicEnv } from '@/lib/env';
import type { Database } from './types';

type BrowserSupabase = ReturnType<typeof createBrowserClient<Database>>;

let browserClient: BrowserSupabase | null = null;

/**
 * Supabase client for Client Components (Realtime, Storage uploads).
 * Uses only the public anon key; RLS decides what the user can see.
 * Returns null when Supabase is not configured yet.
 */
export function getBrowserClient(): BrowserSupabase | null {
  if (browserClient) return browserClient;
  const env = getPublicEnv();
  if (!env) return null;
  browserClient = createBrowserClient<Database>(env.supabaseUrl, env.supabaseAnonKey);
  return browserClient;
}

/**
 * Browser client ready for Realtime: hands the signed-in user's access token
 * to the Realtime socket before any channel joins. Without it a channel joins
 * as anon and Postgres RLS (correctly) sends no rows.
 */
export async function getRealtimeClient(): Promise<BrowserSupabase | null> {
  const supabase = getBrowserClient();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  if (data.session) await supabase.realtime.setAuth(data.session.access_token);
  return supabase;
}

/**
 * A channel topic unique to this page view. Realtime tracks channels by topic,
 * so after a reload the old socket closing could take a shared topic's
 * subscription with it; a fresh suffix keeps each page view's channel separate.
 */
export function channelName(base: string): string {
  return `${base}-${Math.random().toString(36).slice(2, 10)}`;
}
