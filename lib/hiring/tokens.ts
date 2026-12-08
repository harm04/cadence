import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Offer links: a random single-use token; only its SHA-256 is stored. */
export function newOfferToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

export type OfferTokenState = 'ok' | 'unknown' | 'expired' | 'used' | 'voided';
export function offerTokenState(
  row: { status: string; token_expires_at: string | null; response_token_hash: string | null } | null,
  presentedHash: string,
  now: Date = new Date(),
): OfferTokenState {
  if (!row || !row.response_token_hash) return 'unknown';
  const a = Buffer.from(row.response_token_hash);
  const b = Buffer.from(presentedHash);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return 'unknown';
  if (row.status === 'Accepted' || row.status === 'Declined') return 'used';
  if (row.status === 'Withdrawn') return 'voided';
  if (row.status !== 'Sent') return 'unknown';
  if (row.token_expires_at && new Date(row.token_expires_at).getTime() < now.getTime()) return 'expired';
  return 'ok';
}

/** A confirm token binds the exact recipients and content shown in the preview: any change breaks it. */
export interface ConfirmPayload {
  userId: string;
  from: string;
  replyTo: string | null;
  templateId: string | null;
  subject: string;
  body: string;
  heading: string | null;
  buttonLabel: string | null;
  buttonLink: string | null;
  /** SHA-256 over every recipient's exact subject, text and HTML. */
  contentHash: string;
  applicationIds: string[];
  sendAfterHours: number;
  exp: number;
}

function secret(): string {
  const s = process.env.HIRING_CONFIRM_SECRET || process.env.SETTINGS_ENCRYPTION_KEY || '';
  if (s.length < 16) throw new Error('HIRING_CONFIRM_SECRET or SETTINGS_ENCRYPTION_KEY must be set.');
  return s;
}

function canonical(p: ConfirmPayload): string {
  return JSON.stringify([p.userId, p.from, p.replyTo, p.templateId, p.subject, p.body, p.heading, p.buttonLabel, p.buttonLink, p.contentHash, [...p.applicationIds].sort(), p.sendAfterHours, p.exp]);
}

export function signConfirm(p: ConfirmPayload): string {
  const sig = createHmac('sha256', secret()).update(canonical(p)).digest('base64url');
  return `${Buffer.from(JSON.stringify(p)).toString('base64url')}.${sig}`;
}

export function verifyConfirm(token: string, now: Date = new Date()): ConfirmPayload | null {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  let p: ConfirmPayload;
  try {
    p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as ConfirmPayload;
  } catch {
    return null;
  }
  const expect = createHmac('sha256', secret()).update(canonical(p)).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expect);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return p.exp >= now.getTime() ? p : null;
}
