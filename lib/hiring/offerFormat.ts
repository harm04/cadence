/** Pure formatting helpers for the offer letter (client and server). */

/** 120000 -> "1,20,000" (Indian digit grouping). */
export function indianGrouping(n: number): string {
  const s = String(Math.max(0, Math.round(n)));
  if (s.length <= 3) return s;
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${rest},${last3}`;
}

/** 120000 -> "₹1,20,000/-" */
export function formatRupees(n: number): string {
  return `₹${indianGrouping(n)}/-`;
}

export function ordinalSuffix(day: number): 'st' | 'nd' | 'rd' | 'th' {
  const m100 = day % 100;
  if (m100 >= 11 && m100 <= 13) return 'th';
  switch (day % 10) {
    case 1:
      return 'st';
    case 2:
      return 'nd';
    case 3:
      return 'rd';
    default:
      return 'th';
  }
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2026-12-05" -> "05th December, 2026". Empty string for a bad date. */
export function formatLongDate(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  if (!m) return '';
  const day = Number(m[3]);
  const month = MONTHS[Number(m[2]) - 1];
  if (!month || day < 1 || day > 31) return '';
  return `${m[3]}${ordinalSuffix(day)} ${month}, ${m[1]}`;
}

/** Today in Asia/Kolkata as YYYY-MM-DD. */
export function todayIst(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const probationPeriod = (months: number): string => `${months} ${months === 1 ? 'month' : 'months'}`;

/** Safe ASCII file name part: letters, digits and hyphens only. */
export function safeFilePart(name: string): string {
  const s = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || 'Candidate';
}
export const offerFileName = (candidateName: string): string => `Offer-Letter-${safeFilePart(candidateName)}.pdf`;
