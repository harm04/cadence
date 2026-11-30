'use server';

import { z } from 'zod';
import { getCurrentStaff } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { fail, fromUnknownError, ok, type ActionResult } from './result';

export interface SearchHit {
  kind: 'client' | 'task';
  title: string;
  detail: string;
  href: string;
}

const querySchema = z.string().trim().min(1).max(80);

/** Removes characters that have meaning inside a PostgREST or() filter. */
function clean(q: string): string {
  return q
    .replace(/[,()%_*\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Global search (top bar): clients by name or code, tasks by title or code. Read-only, RLS applies. */
export async function searchAction(raw: string): Promise<ActionResult<SearchHit[]>> {
  try {
    const user = await getCurrentStaff();
    if (!user) return fail('Sign in to search.');
    const parsed = querySchema.safeParse(raw);
    if (!parsed.success) return ok([]);
    const q = clean(parsed.data);
    if (!q) return ok([]);

    const supabase = await createClient();
    const [clients, tasks] = await Promise.all([
      supabase
        .from('clients')
        .select('client_code, name, client_type')
        .is('archived_at', null)
        .or(`name.ilike.%${q}%,client_code.ilike.%${q}%`)
        .order('sort_order')
        .limit(6),
      supabase
        .from('tasks_master')
        .select('task_code, title, phase_code, phase_name')
        .is('archived_at', null)
        .or(`title.ilike.%${q}%,task_code.ilike.%${q}%`)
        .order('phase_seq')
        .order('sort_order')
        .limit(8),
    ]);
    if (clients.error) throw clients.error;
    if (tasks.error) throw tasks.error;

    const hits: SearchHit[] = [
      ...clients.data.map((c) => ({
        kind: 'client' as const,
        title: c.name,
        detail: `${c.client_code} · ${c.client_type}`,
        href: `/clients/${c.client_code}`,
      })),
      ...tasks.data.map((t) => ({
        kind: 'task' as const,
        title: t.title,
        detail: `${t.task_code} · ${t.phase_code} · ${t.phase_name}`,
        href: `/tracker?task=${t.task_code}`,
      })),
    ];
    return ok(hits);
  } catch (err) {
    return fromUnknownError(err);
  }
}
