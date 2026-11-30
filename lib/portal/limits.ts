/**
 * Client portal sign-in limits (spec 6): a code works for 10 minutes and
 * allows 5 tries, and one email can ask for 3 codes in 15 minutes.
 * Pure functions over the attempt log, so they are unit tested.
 */

export const CODE_TTL_MINUTES = 10;
export const MAX_VERIFY_TRIES = 5;
export const MAX_SENDS = 3;
export const SEND_WINDOW_MINUTES = 15;
/** Per network address, across emails, to slow down guessing many inboxes. */
export const MAX_SENDS_PER_IP = 10;
export const SESSION_DAYS = 30;

export interface Attempt {
  kind: 'send' | 'verify_fail' | 'verify_ok';
  created_at: string;
}

const MIN = 60_000;

export type Decision = { ok: true } | { ok: false; error: string };

function minutesLabel(n: number): string {
  return n === 1 ? '1 minute' : `${n} minutes`;
}

/** May this email get another code now? `attempts` are for this email, newest first or any order. */
export function decideSend(attempts: Attempt[], now: Date, ipSends = 0): Decision {
  const since = now.getTime() - SEND_WINDOW_MINUTES * MIN;
  const sends = attempts
    .filter((a) => a.kind === 'send')
    .map((a) => new Date(a.created_at).getTime())
    .filter((t) => t > since)
    .sort((a, b) => a - b);
  if (sends.length >= MAX_SENDS || ipSends >= MAX_SENDS_PER_IP) {
    const oldest = sends[0] ?? now.getTime();
    const wait = Math.max(1, Math.ceil((oldest + SEND_WINDOW_MINUTES * MIN - now.getTime()) / MIN));
    return { ok: false, error: `You asked for ${MAX_SENDS} codes in a short time. Try again in ${minutesLabel(wait)}.` };
  }
  return { ok: true };
}

/** May this email try a code now? Counts only tries since the latest code. */
export function decideVerify(attempts: Attempt[], now: Date): Decision & { triesLeft?: number } {
  const lastSend = attempts
    .filter((a) => a.kind === 'send')
    .map((a) => new Date(a.created_at).getTime())
    .reduce((m, t) => Math.max(m, t), 0);
  if (!lastSend || now.getTime() - lastSend > CODE_TTL_MINUTES * MIN) {
    return { ok: false, error: 'This code has expired. Send a new code.' };
  }
  const fails = attempts.filter((a) => a.kind === 'verify_fail' && new Date(a.created_at).getTime() >= lastSend).length;
  if (fails >= MAX_VERIFY_TRIES) return { ok: false, error: 'Too many wrong codes. Send a new code.' };
  return { ok: true, triesLeft: MAX_VERIFY_TRIES - fails };
}

/** Message after a wrong code, given the tries left before it. */
export function wrongCodeMessage(triesLeftBefore: number): string {
  const left = triesLeftBefore - 1;
  if (left <= 0) return 'That code is not right. Send a new code.';
  return `That code is not right. ${left === 1 ? '1 try' : `${left} tries`} left.`;
}

/** Portal sessions last 30 days from sign-in on that device. */
export function sessionExpired(lastSignInAt: string | null | undefined, now: Date): boolean {
  if (!lastSignInAt) return false;
  const t = new Date(lastSignInAt).getTime();
  return Number.isFinite(t) && now.getTime() - t > SESSION_DAYS * 24 * 60 * MIN;
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}
