/**
 * Remember the client someone last worked on (QA item 16), so Client 360 and
 * the Reports upload dialog open on that client instead of the newest one.
 * A plain cookie: it holds only a client code, never anything private.
 */
export const LAST_CLIENT_COOKIE = 'cad_last_client';
const CODE = /^[A-Za-z0-9_-]{1,40}$/;

export function rememberClient(code: string | null | undefined): void {
  if (typeof document === 'undefined' || !code || !CODE.test(code)) return;
  document.cookie = `${LAST_CLIENT_COOKIE}=${encodeURIComponent(code)}; path=/; max-age=${60 * 60 * 24 * 30}; samesite=lax`;
}

/** First candidate code that names a listed client, else the first client. */
export function pickClient<T extends { code: string }>(list: readonly T[], ...codes: Array<string | null | undefined>): T | null {
  for (const code of codes) {
    if (!code) continue;
    const hit = list.find((c) => c.code === code);
    if (hit) return hit;
  }
  return list[0] ?? null;
}
