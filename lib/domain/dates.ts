import { addDays, differenceInCalendarDays, parseISO } from 'date-fns';
import { formatInTimeZone, toZonedTime } from 'date-fns-tz';

/** All business dates are Asia/Kolkata (spec 0.6). Timestamps are stored in UTC. */
export const IST = 'Asia/Kolkata';

/** Today's calendar date in IST as YYYY-MM-DD. */
export function todayIst(now: Date = new Date()): string {
  return formatInTimeZone(now, IST, 'yyyy-MM-dd');
}

/** "29 Nov 2026" for a Date or ISO timestamp (shown in IST) or a YYYY-MM-DD business date. */
/** Monday of the IST week containing the day (same as week_start_ist in SQL). */
export function weekStartIst(day: string = todayIst()): string {
  const d = new Date(`${day}T00:00:00Z`);
  const isoDow = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  d.setUTCDate(d.getUTCDate() - (isoDow - 1));
  return d.toISOString().slice(0, 10);
}

export function formatDay(value: Date | string, withYear = true): string {
  const pattern = withYear ? 'd MMM yyyy' : 'd MMM';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value))
    return formatInTimeZone(parseISO(`${value}T00:00:00+05:30`), IST, pattern);
  if (typeof value === 'string') return formatInTimeZone(new Date(value), IST, pattern);
  return formatInTimeZone(value, IST, pattern);
}

/** Time label with an explicit IST tag, for example "3:45 PM IST". */
export function formatTimeIst(value: Date | string): string {
  const d = typeof value === 'string' ? new Date(value) : value;
  return `${formatInTimeZone(d, IST, 'h:mm a')} IST`;
}

/** Date window as shown in Tracker cells: "16 Nov - 1 Dec". */
export function formatWindow(start: string, end: string): string {
  if (start === end) return formatDay(start, false);
  return `${formatDay(start, false)} - ${formatDay(end, false)}`;
}

/** Adds whole days to a YYYY-MM-DD business date. */
export function addBusinessDays(date: string, days: number): string {
  return formatInTimeZone(addDays(parseISO(`${date}T12:00:00+05:30`), days), IST, 'yyyy-MM-dd');
}

/** Calendar days from a to b (b - a) for YYYY-MM-DD dates. */
export function daysBetween(a: string, b: string): number {
  return differenceInCalendarDays(parseISO(b), parseISO(a));
}

/** Client month number since onboarding (month 1 = first 30 days), as in the prototype. */
export function clientMonth(onboardingDate: string, today: string = todayIst()): number {
  return Math.floor(daysBetween(onboardingDate, today) / 30) + 1;
}

/** The IST wall-clock Date for a UTC instant (for date-fns helpers that read local fields). */
export function zonedNow(now: Date = new Date()): Date {
  return toZonedTime(now, IST);
}
