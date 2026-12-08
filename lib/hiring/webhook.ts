import { createHmac, timingSafeEqual } from 'node:crypto';

/** Svix signature check (the scheme Resend webhooks use): HMAC-SHA256 of "id.timestamp.body" with the base64 secret after "whsec_". */
export function verifySvix(
  body: string,
  h: { id: string | null; timestamp: string | null; signature: string | null },
  secret: string,
  now: Date = new Date(),
  toleranceSec = 300,
): boolean {
  if (!h.id || !h.timestamp || !h.signature || !secret) return false;
  const ts = Number(h.timestamp);
  if (!Number.isFinite(ts) || Math.abs(now.getTime() / 1000 - ts) > toleranceSec) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expect = createHmac('sha256', key).update(`${h.id}.${h.timestamp}.${body}`).digest('base64');
  return h.signature.split(' ').some((part) => {
    const sig = part.split(',')[1] ?? '';
    const a = Buffer.from(sig);
    const b = Buffer.from(expect);
    return a.length === b.length && timingSafeEqual(a, b);
  });
}
