import { similarity } from '@/lib/pilot/fuzzy';

export function normalizeEmail(e: string | null | undefined): string | null {
  const v = (e ?? '').trim().toLowerCase();
  return v || null;
}

/** E.164. A 10 digit number is taken as Indian (+91). Returns null for anything that cannot be a number. */
export function normalizePhone(p: string | null | undefined, defaultCode = '91'): string | null {
  if (!p) return null;
  const raw = p.trim();
  let digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  if (raw.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = defaultCode + digits.slice(1);
  else if (digits.length === 10) digits = defaultCode + digits;
  return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
}

export interface KnownCandidate {
  id: string;
  full_name: string;
  email: string | null;
  phone_norm: string | null;
  current_company: string | null;
}

export type DuplicateKind = 'email' | 'phone' | 'possible';
export interface DuplicateHit {
  kind: DuplicateKind;
  candidateId: string;
}

/** Email (exact, any case), then phone (E.164), then a similar name at a similar company ("possible"). */
export function findDuplicate(
  draft: { full_name: string; email: string | null; phone: string | null; current_company: string | null },
  known: readonly KnownCandidate[],
): DuplicateHit | null {
  const email = normalizeEmail(draft.email);
  if (email) {
    const hit = known.find((k) => normalizeEmail(k.email) === email);
    if (hit) return { kind: 'email', candidateId: hit.id };
  }
  const phone = normalizePhone(draft.phone);
  if (phone) {
    const hit = known.find((k) => k.phone_norm === phone);
    if (hit) return { kind: 'phone', candidateId: hit.id };
  }
  if (draft.full_name && draft.current_company) {
    const hit = known.find(
      (k) => k.current_company && similarity(draft.full_name, k.full_name) >= 0.85 && similarity(draft.current_company!, k.current_company) >= 0.85,
    );
    if (hit) return { kind: 'possible', candidateId: hit.id };
  }
  return null;
}
