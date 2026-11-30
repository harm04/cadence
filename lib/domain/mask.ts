/** "owner@barcode.test" becomes "ow•••@bar•••.test" (spec 3.6: members see a masked portal email). */
export function maskEmail(email: string | null | undefined): string {
  if (!email) return 'Not set';
  const [user = '', domain = ''] = email.split('@');
  const dot = domain.lastIndexOf('.');
  const host = dot > 0 ? domain.slice(0, dot) : domain;
  const tld = dot > 0 ? domain.slice(dot) : '';
  return `${user.slice(0, 2)}•••@${host.slice(0, 3)}•••${tld}`;
}

/** "https://docs.google.com/spreadsheets/d/abc" becomes "docs.google.com/spreadsheets/d/••••". */
export function maskUrl(url: string | null | undefined): string {
  if (!url) return 'Not set';
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    return `${u.host}/${parts.slice(0, Math.max(1, parts.length - 1)).join('/')}/••••`;
  } catch {
    return '••••';
  }
}
