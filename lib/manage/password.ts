/** Server-side password generator (spec 6): 12 characters, no look-alike characters (0 O 1 l I). */
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';
const SYMBOLS = '#$%*+-=?@';
const ALL = UPPER + LOWER + DIGITS + SYMBOLS;

function pick(set: string, n: number, bytes: Uint32Array, offset: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i += 1) out.push(set[bytes[offset + i]! % set.length]!);
  return out;
}

export function generatePassword(length = 12): string {
  const bytes = new Uint32Array(length + length);
  globalThis.crypto.getRandomValues(bytes);
  // At least one of each kind, the rest from the full set, then shuffled.
  const chars = [
    ...pick(UPPER, 1, bytes, 0),
    ...pick(LOWER, 1, bytes, 1),
    ...pick(DIGITS, 1, bytes, 2),
    ...pick(SYMBOLS, 1, bytes, 3),
    ...pick(ALL, length - 4, bytes, 4),
  ];
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = bytes[length + i]! % (i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join('');
}

export const AMBIGUOUS = /[0O1lI]/;
