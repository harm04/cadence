export const MERGE_FIELDS = [
  'candidate_first_name',
  'candidate_name',
  'opening_title',
  'interview_datetime',
  'interview_link',
  'company_name',
  'sender_name',
  'offer_link',
] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];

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
