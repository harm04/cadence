import type { SupabaseClient } from '@supabase/supabase-js';

/** The hiring tables are not in the generated types, so hiring code uses this loosely typed client. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type HDb = SupabaseClient<any, 'public', any>;
export const hdb = (client: unknown): HDb => client as HDb;
