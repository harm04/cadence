/**
 * One definition of a proof link's state, from the stored HTTP code.
 * pending: not checked yet. ok: 200 to 399. broken: 404 or 410 only (the page is gone).
 * unverified: anything else (no reply, 401, 403, 429, 5xx, ...): the site refused our server,
 * the link may open fine in a browser. Mirrors public.link_is_broken in SQL.
 */
export type LinkState = 'pending' | 'ok' | 'broken' | 'unverified';

export function linkState(code: number | null | undefined): LinkState {
  if (code === null || code === undefined) return 'pending';
  if (code >= 200 && code <= 399) return 'ok';
  if (code === 404 || code === 410) return 'broken';
  return 'unverified';
}

export function isBroken(code: number | null | undefined): boolean {
  return linkState(code) === 'broken';
}

export const NOT_VERIFIED_HINT = 'The site did not allow Cadence to check it. Open the link to confirm.';

/** Chip text: the code only for ok, "Broken (404)" for gone pages, "Not verified", or "Checking". */
export function linkChip(code: number | null | undefined): { text: string; state: LinkState; hint?: string } {
  const state = linkState(code);
  if (state === 'ok') return { text: String(code), state };
  if (state === 'broken') return { text: `Broken (${code})`, state };
  if (state === 'unverified') return { text: 'Not verified', state, hint: NOT_VERIFIED_HINT };
  return { text: 'Checking', state };
}
