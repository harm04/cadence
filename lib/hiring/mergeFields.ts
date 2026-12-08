export const MERGE_FIELDS = [
  'candidate_first_name',
  'candidate_name',
  'opening_title',
  'interview_round',
  'interview_datetime',
  'interview_link',
  'company_name',
  'sender_name',
  'offer_link',
] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];

/** Plain labels for the chips in the template editor. */
export const MERGE_LABELS: Record<MergeField, string> = {
  candidate_first_name: 'Candidate first name',
  candidate_name: 'Candidate full name',
  opening_title: 'Opening title',
  interview_round: 'Interview round',
  interview_datetime: 'Interview date and time',
  interview_link: 'Interview link or place',
  company_name: 'Company name',
  sender_name: 'Sender name',
  offer_link: 'Offer link',
};

/** Clearly fake values for previews. */
export const SAMPLE_VALUES: Record<MergeField, string> = {
  candidate_first_name: 'Asha',
  candidate_name: 'Asha Sample',
  opening_title: 'Sample Role',
  interview_round: 'Interview round 1',
  interview_datetime: 'Monday, 5 January 2026 at 11:00 am (Asia/Kolkata)',
  interview_link: 'https://example.com/meet/sample',
  company_name: 'Sample Company',
  sender_name: 'Sample Recruiter',
  offer_link: 'https://example.com/offer/sample',
};

const RE = /\{\{\s*([a-z_]+)\s*\}\}/g;

export function fieldsIn(text: string): string[] {
  return [...new Set([...text.matchAll(RE)].map((m) => m[1]!))];
}

/** Fields the text uses that are not known merge fields. */
export function unknownFields(text: string): string[] {
  return fieldsIn(text).filter((f) => !(MERGE_FIELDS as readonly string[]).includes(f));
}

/**
 * Fills the text. `missing` lists fields that are used but have no value: a send with any is blocked,
 * so a recipient never gets a raw {{field}}.
 */
export function renderTemplate(text: string, values: Partial<Record<string, string | null | undefined>>): { text: string; missing: string[] } {
  const missing = new Set<string>();
  const out = text.replace(RE, (_m, key: string) => {
    const v = values[key];
    if (v === undefined || v === null || String(v).trim() === '') {
      missing.add(key);
      return '';
    }
    return String(v);
  });
  return { text: out, missing: [...missing] };
}

export function firstName(full: string): string {
  return full.trim().split(/\s+/)[0] ?? '';
}
