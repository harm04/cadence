/** Plain date helpers: no client code, so server and client components can both use them. */
export const fmtDay = (iso: string | null | undefined, tz = 'Asia/Kolkata') =>
  iso ? new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: tz }).format(new Date(iso)) : '';
export const fmtWhen = (iso: string, tz = 'Asia/Kolkata') =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: tz }).format(new Date(iso));
export const daysSince = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));
