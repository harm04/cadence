import 'server-only';
import { createClient as createPlainClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { requirePublicEnv } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import type { Database } from '@/lib/supabase/types';
import { todayIst } from '@/lib/domain/dates';
import { buildPortalModel, portalSnapshotSchema, type PortalModel } from './model';
import { decideSend, decideVerify, normalizeEmail, wrongCodeMessage, type Attempt, type Decision } from './limits';

/**
 * Client portal data and sign-in. The portal is served with the service
 * role (spec 5), always filtered to the client that the signed-in portal
 * user belongs to, which Postgres resolves with portal_client_id().
 */

export interface PortalSession {
  clientId: string;
  email: string;
}

/** The signed-in portal user and their client, or null. */
export async function getPortalSession(): Promise<PortalSession | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: clientId } = await supabase.rpc('portal_client_id');
  if (!clientId) return null;
  return { clientId, email: user.email ?? '' };
}

export async function loadPortalModel(clientId: string): Promise<PortalModel | null> {
  const admin = createAdminClient();
  const today = todayIst();
  const { data, error } = await admin.rpc('portal_snapshot', { p_client_id: clientId, p_today: today });
  if (error) throw new Error(`Could not load the portal: ${error.message}`);
  const parsed = portalSnapshotSchema.safeParse(data);
  if (!parsed.success) {
    if ((data as { client?: unknown } | null)?.client == null) return null;
    throw new Error('Portal data had an unexpected shape.');
  }
  return buildPortalModel(parsed.data, today);
}

/** Can this report be opened by this client? Returns where it lives. */
export async function portalReportTarget(
  clientId: string,
  reportId: string,
): Promise<{ path: string | null; url: string | null; name: string } | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from('client_reports')
    .select('client_id, storage_path, file_url, file_name, hidden_from_client, status, report_type, month_label')
    .eq('id', reportId)
    .maybeSingle();
  if (!data || data.client_id !== clientId || data.hidden_from_client || data.status === 'Preparing') return null;
  return { path: data.storage_path, url: data.file_url, name: data.file_name ?? `${data.report_type} ${data.month_label}.pdf` };
}

/** A 1 hour signed link to a report PDF in the private bucket. */
export async function signedReportUrl(path: string, download: string | null): Promise<string | null> {
  const admin = createAdminClient();
  const { data } = await admin.storage
    .from('client-reports')
    .createSignedUrl(path.replace(/^client-reports\//, ''), 3600, download ? { download } : undefined);
  return data?.signedUrl ?? null;
}

const emailSchema = z.string().trim().toLowerCase().email().max(254);
const codeSchema = z.string().regex(/^\d{6}$/);

async function attemptsFor(email: string): Promise<Attempt[]> {
  const admin = createAdminClient();
  const since = new Date(Date.now() - 60 * 60_000).toISOString();
  const { data } = await admin
    .from('portal_auth_attempts')
    .select('kind, created_at')
    .eq('email', email)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(50);
  return (data ?? []) as Attempt[];
}

async function record(email: string, kind: Attempt['kind'], ip: string | null) {
  const admin = createAdminClient();
  await admin.from('portal_auth_attempts').insert({ email, kind, ip });
}

const SENT_GENERIC: Decision = { ok: true };

/**
 * Step 1: email. Answers the same way whether or not the email is set up,
 * so the form cannot be used to find out who is a client.
 */
export async function requestPortalCode(rawEmail: string, ip: string | null): Promise<Decision> {
  const parsed = emailSchema.safeParse(rawEmail);
  if (!parsed.success) return { ok: false, error: 'Enter the email your Pixelizt contact has on file.' };
  const email = normalizeEmail(parsed.data);
  const admin = createAdminClient();

  const since = new Date(Date.now() - 15 * 60_000).toISOString();
  const [attempts, ipCount] = await Promise.all([
    attemptsFor(email),
    ip
      ? admin
          .from('portal_auth_attempts')
          .select('id', { count: 'exact', head: true })
          .eq('ip', ip)
          .eq('kind', 'send')
          .gte('created_at', since)
      : Promise.resolve({ count: 0 }),
  ]);
  const decision = decideSend(attempts, new Date(), ipCount.count ?? 0);
  if (!decision.ok) return decision;
  await record(email, 'send', ip);

  const { data: rows } = await admin.from('client_portal_users').select('id, client_id, auth_user_id').eq('email', email);
  const clientIds = (rows ?? []).map((r) => r.client_id);
  const { data: liveClients } = clientIds.length
    ? await admin.from('clients').select('id').in('id', clientIds).is('archived_at', null)
    : { data: [] as { id: string }[] };
  const live = new Set((liveClients ?? []).map((c) => c.id));
  const row = (rows ?? []).find((r) => live.has(r.client_id));
  if (!row) return SENT_GENERIC;

  // Staff accounts sign in on the staff page, never through the portal form. Checked before anything
  // is written, so a staff auth id can never land in client_portal_users.auth_user_id.
  let authId = row.auth_user_id;
  if (!authId) {
    const { data: existing } = await admin.rpc('auth_user_id_by_email', { p_email: email });
    authId = existing ?? null;
  }
  const { data: staffByEmail } = await admin.from('users_profile').select('id').ilike('work_email', email).limit(1);
  const { data: staffById } = authId ? await admin.from('users_profile').select('id').eq('id', authId).maybeSingle() : { data: null };
  if (staffByEmail?.length || staffById) {
    console.warn('portal: staff email requested portal code', row.client_id);
    return SENT_GENERIC;
  }
  if (!authId) {
    const { data: created, error } = await admin.auth.admin.createUser({ email, email_confirm: true, app_metadata: { portal: true } });
    if (error || !created.user) return { ok: false, error: 'We could not send a code right now. Try again in a few minutes.' };
    authId = created.user.id;
  }
  if (!row.auth_user_id) {
    await admin.from('client_portal_users').update({ auth_user_id: authId }).eq('email', email).is('auth_user_id', null);
  }

  const env = requirePublicEnv();
  const anon = createPlainClient<Database>(env.supabaseUrl, env.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { error } = await anon.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
  if (error) return { ok: false, error: 'We could not send a code right now. Try again in a few minutes.' };
  return SENT_GENERIC;
}

/** Step 2: code. Signs the browser in (sets the session cookies) when it is right. */
export async function verifyPortalCode(rawEmail: string, rawCode: string, ip: string | null): Promise<Decision> {
  const e = emailSchema.safeParse(rawEmail);
  const c = codeSchema.safeParse(String(rawCode ?? '').replace(/\D/g, ''));
  if (!e.success) return { ok: false, error: 'Enter your email again.' };
  if (!c.success) return { ok: false, error: 'Enter the 6-digit code from the email.' };
  const email = normalizeEmail(e.data);

  const gate = decideVerify(await attemptsFor(email), new Date());
  if (!gate.ok) return { ok: false, error: gate.error };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({ email, token: c.data, type: 'email' });
  if (error || !data.user) {
    await record(email, 'verify_fail', ip);
    return { ok: false, error: wrongCodeMessage(gate.triesLeft ?? 1) };
  }
  const { data: clientId } = await supabase.rpc('portal_client_id');
  if (!clientId) {
    await supabase.auth.signOut({ scope: 'local' });
    await record(email, 'verify_fail', ip);
    return { ok: false, error: 'This email is not set up for a client portal. Ask your Pixelizt contact.' };
  }
  await record(email, 'verify_ok', ip);
  return { ok: true };
}

/** The caller's network address, as Vercel passes it. */
export function requestIp(headers: Headers): string | null {
  const fwd = headers.get('x-forwarded-for');
  return (fwd ? fwd.split(',')[0]?.trim() : headers.get('x-real-ip')) || null;
}
