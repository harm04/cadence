'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { getPublicEnv } from '@/lib/env';
import { createClient } from '@/lib/supabase/server';

const signInSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter your work email.'),
  password: z.string().min(1, 'Enter your password.').max(200),
  next: z.string().optional(),
});

export interface SignInState {
  error: string | null;
  email: string;
}

/** Only same-site relative paths are allowed as a post sign-in destination. */
export async function safeNextPath(next: string | undefined | null): Promise<string> {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/';
  if (next.startsWith('/sign-in') || next.startsWith('/p')) return '/';
  return next;
}

export async function signInAction(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const parsed = signInSchema.safeParse({
    email: formData.get('email'),
    password: formData.get('password'),
    next: formData.get('next') ?? undefined,
  });
  const email = String(formData.get('email') ?? '');
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Check your email and password.', email };
  }
  if (!getPublicEnv()) {
    return { error: 'Cadence is not connected to Supabase yet. Set the environment variables first.', email };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });
  if (error || !data.user) {
    return { error: 'Email or password is incorrect.', email };
  }

  const { data: profile } = await supabase.from('team_public').select('id, is_active').eq('id', data.user.id).maybeSingle();
  if (!profile || !profile.is_active) {
    await supabase.auth.signOut();
    return { error: 'This account does not have access to Cadence. Ask an Admin to check your team profile.', email };
  }

  redirect(await safeNextPath(parsed.data.next));
}

export async function signOutAction(): Promise<void> {
  if (getPublicEnv()) {
    const supabase = await createClient();
    await supabase.auth.signOut();
  }
  redirect('/sign-in');
}
