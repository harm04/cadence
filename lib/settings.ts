import 'server-only';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import type { AppSettingsRow } from '@/lib/supabase/types';

/**
 * Integration secrets in app_settings (spec 7 and 9). Values are encrypted
 * with AES-256-GCM using SETTINGS_ENCRYPTION_KEY before they reach the
 * database, and app_settings is readable by the service role only. Env vars
 * are the fallback when nothing is stored.
 */

export type SecretKey = 'groq' | 'gemini' | 'slack' | 'resend';

const COLUMN: Record<SecretKey, 'groq_api_key_enc' | 'gemini_api_key_enc' | 'slack_webhook_url_enc' | 'resend_api_key_enc'> = {
  groq: 'groq_api_key_enc',
  gemini: 'gemini_api_key_enc',
  slack: 'slack_webhook_url_enc',
  resend: 'resend_api_key_enc',
};

const ENV: Record<SecretKey, string> = {
  groq: 'GROQ_API_KEY',
  gemini: 'GEMINI_API_KEY',
  slack: 'SLACK_WEBHOOK_URL',
  resend: 'RESEND_API_KEY',
};

function key(): Buffer {
  const raw = process.env.SETTINGS_ENCRYPTION_KEY ?? '';
  if (raw.length < 16) throw new Error('SETTINGS_ENCRYPTION_KEY is missing or shorter than 16 characters.');
  return createHash('sha256').update(raw).digest();
}

/** iv (12) + tag (16) + ciphertext, as a Postgres bytea hex literal. */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `\\x${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('hex')}`;
}

export function decryptSecret(hex: string | null): string | null {
  if (!hex) return null;
  const buf = Buffer.from(hex.replace(/^\\x/, ''), 'hex');
  if (buf.length < 29) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(), buf.subarray(0, 12));
    decipher.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** "gsk_••••4f2a": the first 4 and last 4 characters only. */
export function maskSecret(value: string | null): string | null {
  if (!value) return null;
  if (value.length <= 8) return '••••';
  return `${value.slice(0, 4)}••••${value.slice(-4)}`;
}

async function row(): Promise<AppSettingsRow | null> {
  const { data } = await createAdminClient().from('app_settings').select('*').eq('id', 1).maybeSingle();
  return data;
}

export interface ResolvedSecret {
  value: string | null;
  source: 'saved' | 'env' | 'none';
}

/** A secret from app_settings, else from the environment. Server only. */
export async function getSecret(name: SecretKey): Promise<ResolvedSecret> {
  const saved = decryptSecret((await row().catch(() => null))?.[COLUMN[name]] ?? null);
  if (saved) return { value: saved, source: 'saved' };
  const env = process.env[ENV[name]] ?? '';
  return env ? { value: env, source: 'env' } : { value: null, source: 'none' };
}

export async function getResendFrom(): Promise<string | null> {
  return (await row().catch(() => null))?.resend_from_email || process.env.RESEND_FROM_EMAIL || null;
}

export async function saveSecret(name: SecretKey, value: string | null, userId: string): Promise<void> {
  const patch: Partial<AppSettingsRow> = { id: 1, updated_by: userId };
  patch[COLUMN[name]] = value ? encryptSecret(value) : null;
  const { error } = await createAdminClient().from('app_settings').upsert(patch, { onConflict: 'id' });
  if (error) throw new Error(error.message);
}
