/**
 * The "When" label of a task is a sentence about its day window, so it must
 * agree with the start and end day offsets (offset 0 is Day 1). These pure
 * helpers keep the two in step (QA round 1, item 9).
 */

/** The labels a person may choose for a window. The first is the default. */
export function whenOptions(start: number, end: number): string[] {
  const a = start + 1;
  const b = end + 1;
  if (start === end) return start === 0 ? ['Day 1', 'By Day 1'] : [`Day ${a}`];
  const out = [`Days ${a}-${b}`];
  if (start === 0) out.push(`By Day ${b}`);
  return out;
}

export function defaultWhen(start: number, end: number): string {
  return whenOptions(start, end)[0]!;
}

/** True when the label describes exactly this window, e.g. "Days 31-40" for 30..39. */
export function whenMatches(label: string, start: number, end: number): boolean {
  const base = label.replace(/\s+after onboarding$/i, '').trim();
  return whenOptions(start, end).some((o) => o.toLowerCase() === base.toLowerCase());
}

/** Reads a label back into offsets, or null when it is not one of the three forms. */
export function parseWhen(label: string): { start: number; end: number } | null {
  const base = label.replace(/\s+after onboarding$/i, '').replace(/\s+/g, ' ').trim();
  let m = /^Day (\d{1,4})$/i.exec(base);
  if (m) {
    const d = Number(m[1]);
    return d >= 1 ? { start: d - 1, end: d - 1 } : null;
  }
  m = /^By Day (\d{1,4})$/i.exec(base);
  if (m) {
    const d = Number(m[1]);
    return d >= 1 ? { start: 0, end: d - 1 } : null;
  }
  m = /^Days (\d{1,4})-(\d{1,4})$/i.exec(base);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    return a >= 1 && b >= a ? { start: a - 1, end: b - 1 } : null;
  }
  return null;
}

/** Shown in the placeholder and in the error when a typed When is not understood. */
export const WHEN_FORMS = '"Day 5", "By Day 10" or "Days 31-40" (add " after onboarding" if you like)';
