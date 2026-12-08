import { similarity } from '@/lib/pilot/fuzzy';

/** Candidate fields an import can fill, with the header words that suggest each. */
export const IMPORT_FIELDS = [
  { key: 'full_name', label: 'Full name', hints: ['full name', 'name', 'candidate name', 'candidate'] },
  { key: 'email', label: 'Email', hints: ['email', 'e-mail', 'email address', 'mail'] },
  { key: 'phone', label: 'Phone', hints: ['phone', 'mobile', 'contact number', 'contact', 'whatsapp'] },
  { key: 'location', label: 'Location', hints: ['location', 'city', 'current location'] },
  { key: 'current_company', label: 'Current company', hints: ['company', 'current company', 'employer', 'organisation', 'organization'] },
  { key: 'current_title', label: 'Current title', hints: ['title', 'designation', 'current role', 'job title', 'position'] },
  { key: 'experience_years', label: 'Experience (years)', hints: ['experience', 'total experience', 'years of experience', 'exp'] },
  { key: 'notice_period_days', label: 'Notice period (days)', hints: ['notice', 'notice period'] },
  { key: 'expected_ctc', label: 'Expected CTC', hints: ['expected ctc', 'expected salary', 'ectc', 'expected'] },
  { key: 'current_ctc', label: 'Current CTC', hints: ['current ctc', 'current salary', 'cctc'] },
  { key: 'linkedin_url', label: 'LinkedIn', hints: ['linkedin', 'linkedin url', 'linkedin profile'] },
  { key: 'portfolio_url', label: 'Portfolio', hints: ['portfolio', 'website', 'portfolio url'] },
  { key: 'source', label: 'Source', hints: ['source', 'channel'] },
  { key: 'source_detail', label: 'Source detail', hints: ['source detail', 'referred by', 'referrer'] },
  { key: 'tags', label: 'Tags', hints: ['tags', 'skills', 'labels'] },
] as const;
export type ImportFieldKey = (typeof IMPORT_FIELDS)[number]['key'];
export type Mapping = Partial<Record<ImportFieldKey, number>>;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Header index for each field, by exact hint match first, then close match. A column is used once. */
export function guessMapping(headers: string[]): Mapping {
  const out: Mapping = {};
  const used = new Set<number>();
  const heads = headers.map(norm);
  for (const pass of ['exact', 'fuzzy'] as const) {
    for (const f of IMPORT_FIELDS) {
      if (out[f.key] !== undefined) continue;
      let best = -1;
      let bestScore = 0;
      heads.forEach((h, i) => {
        if (used.has(i) || !h) return;
        const score = Math.max(...f.hints.map((x) => (h === x ? 1 : pass === 'fuzzy' ? similarity(h, x) : 0)));
        if (score > bestScore && (pass === 'exact' ? score === 1 : score >= 0.8)) {
          best = i;
          bestScore = score;
        }
      });
      if (best >= 0) {
        out[f.key] = best;
        used.add(best);
      }
    }
  }
  return out;
}

export interface CandidateDraft {
  full_name: string;
  email: string | null;
  phone: string | null;
  location: string | null;
  current_company: string | null;
  current_title: string | null;
  experience_years: number | null;
  notice_period_days: number | null;
  expected_ctc: number | null;
  current_ctc: number | null;
  linkedin_url: string | null;
  portfolio_url: string | null;
  source: string | null;
  source_detail: string | null;
  tags: string[];
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const num = (s: string): number | null => {
  const n = Number(s.replace(/[, ]/g, ''));
  return s.trim() !== '' && Number.isFinite(n) ? n : null;
};

/** The mapping needs a name column and an email or phone column. */
export function mappingProblems(m: Mapping): string[] {
  const out: string[] = [];
  if (m.full_name === undefined) out.push('Map a column to Full name.');
  if (m.email === undefined && m.phone === undefined) out.push('Map a column to Email or Phone.');
  return out;
}

export function applyMapping(row: string[], m: Mapping): { draft: CandidateDraft; errors: string[] } {
  const get = (k: ImportFieldKey) => {
    const i = m[k];
    const v = i === undefined ? '' : (row[i] ?? '').trim();
    return v === '' ? null : v;
  };
  const email = get('email')?.toLowerCase() ?? null;
  const errors: string[] = [];
  const name = get('full_name');
  if (!name) errors.push('No name.');
  if (email && !EMAIL_RE.test(email)) errors.push(`"${email}" is not a valid email.`);
  if (!email && !get('phone')) errors.push('No email or phone.');
  const draft: CandidateDraft = {
    full_name: name ?? '',
    email: email && EMAIL_RE.test(email) ? email : null,
    phone: get('phone'),
    location: get('location'),
    current_company: get('current_company'),
    current_title: get('current_title'),
    experience_years: get('experience_years') ? num(get('experience_years')!) : null,
    notice_period_days: get('notice_period_days') ? num(get('notice_period_days')!) : null,
    expected_ctc: get('expected_ctc') ? num(get('expected_ctc')!) : null,
    current_ctc: get('current_ctc') ? num(get('current_ctc')!) : null,
    linkedin_url: get('linkedin_url'),
    portfolio_url: get('portfolio_url'),
    source: get('source'),
    source_detail: get('source_detail'),
    tags: (get('tags') ?? '').split(/[,;|]/).map((t) => t.trim()).filter(Boolean),
  };
  return { draft, errors };
}
