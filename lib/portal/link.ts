/** The client portal address for an app origin, with the client's email prefilled on the sign-in screen when known. */
export function portalLink(origin: string, email?: string | null): string {
  const base = `${origin.replace(/\/+$/, '')}/p`;
  const e = (email ?? '').trim();
  return e ? `${base}?email=${encodeURIComponent(e)}` : base;
}

/** An email taken from a ?email= parameter, or '' when it does not look like one. */
export function prefillEmail(raw: string | null | undefined): string {
  const e = (raw ?? '').trim().slice(0, 254);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : '';
}

/** The 6-digit sign-in code from whatever was typed or pasted ("123 456", "123-456"). Exactly 6 digits, else null. */
export function normalizePortalCode(raw: unknown): string | null {
  const digits = String(raw ?? '').replace(/\D/g, '');
  return /^\d{6}$/.test(digits) ? digits : null;
}
