/** The offer letter wording: code defaults, token rules and filling. Pure. */
import { formatLongDate, formatRupees, probationPeriod } from '@/lib/hiring/offerFormat';

export const OFFER_TOKENS = [
  'company_name',
  'company_email',
  'company_phone',
  'company_address',
  'company_website',
  'candidate_name',
  'candidate_email',
  'candidate_address',
  'position',
  'comp_label',
  'comp_amount',
  'joining_date',
  'working_days_hours',
  'probation_period',
  'notice_days',
  'acceptance_days',
  'issue_date',
  'signatory_name',
  'signatory_title',
] as const;
export type OfferToken = (typeof OFFER_TOKENS)[number];

export const TOKEN_LABELS: Record<OfferToken, string> = {
  company_name: 'Company name',
  company_email: 'Company email',
  company_phone: 'Company phone',
  company_address: 'Company address',
  company_website: 'Company website',
  candidate_name: 'Candidate name',
  candidate_email: 'Candidate email',
  candidate_address: 'Candidate address',
  position: 'Position',
  comp_label: 'Stipend or salary',
  comp_amount: 'Amount',
  joining_date: 'Joining date',
  working_days_hours: 'Working days and hours',
  probation_period: 'Probation period',
  notice_days: 'Notice days',
  acceptance_days: 'Acceptance days',
  issue_date: 'Issue date',
  signatory_name: 'Signatory name',
  signatory_title: 'Signatory title',
};

export interface Wording {
  greeting: string;
  heading: string;
  intro: string;
  terms_intro: string;
  terms: { text: string; enabled: boolean }[];
  provisional: string;
  acceptance_window: string;
  sign_off: string[];
  acceptance_label: string;
  acceptance_statement: string;
}

export const DEFAULT_WORDING: Wording = {
  greeting: 'Dear {{candidate_name}},',
  heading: 'Welcome to the {{company_name}} Family!',
  intro:
    '{{company_name}} is pleased to offer you the position of {{position}}. We are confident that you will have a rewarding experience working with us, and that the company will benefit from your knowledge and skills.',
  terms_intro: 'The following are the terms of appointment for the above position:',
  terms: [
    { text: 'Your {{comp_label}} will be {{comp_amount}}, as detailed in the compensation summary shared with you.', enabled: true },
    { text: 'Joining date: {{joining_date}}.', enabled: true },
    { text: 'You will be working {{working_days_hours}}.', enabled: true },
    { text: 'You will be on probation for a period of {{probation_period}} from the date of joining.', enabled: true },
    { text: 'As a valuable resource of the organisation, management may utilise your services in any work of the company.', enabled: true },
    { text: 'The notice period for resignation is {{notice_days}} days.', enabled: true },
    { text: 'The appointment is liable to be terminated by the company for any breach of the terms and conditions of the appointment.', enabled: true },
  ],
  provisional: 'This offer of appointment is provisional and subject to satisfactory reference checks and verification of your documents on joining the company.',
  acceptance_window:
    'On receipt of this letter, please send your email of acceptance within {{acceptance_days}} days of the date of issue. Please join on or before your joining date mentioned above, failing which this offer will be deemed cancelled.',
  sign_off: ['With best wishes,', 'Yours faithfully,', 'For {{company_name}}.'],
  acceptance_label: 'Acceptance of Offer',
  acceptance_statement: 'I, {{candidate_name}}, accept the above offer of appointment and agree to the terms and conditions stated herein.',
};

const TOKEN_RE = /\{\{\s*([a-z_]+)\s*\}\}/g;
export const tokensIn = (t: string): string[] => [...new Set([...t.matchAll(TOKEN_RE)].map((m) => m[1]!))];
export const unknownTokens = (t: string): string[] => tokensIn(t).filter((x) => !(OFFER_TOKENS as readonly string[]).includes(x));
export const hasLongDash = (t: string) => /[\u2013\u2014]/.test(t);

/** Stored wording (possibly partial) over the code defaults. */
export function resolveWording(stored: unknown): Wording {
  const s = (stored && typeof stored === 'object' ? stored : {}) as Partial<Wording>;
  const str = (v: unknown, d: string) => (typeof v === 'string' && v.trim() ? v : d);
  return {
    greeting: str(s.greeting, DEFAULT_WORDING.greeting),
    heading: str(s.heading, DEFAULT_WORDING.heading),
    intro: str(s.intro, DEFAULT_WORDING.intro),
    terms_intro: str(s.terms_intro, DEFAULT_WORDING.terms_intro),
    terms: Array.isArray(s.terms) && s.terms.length ? s.terms.filter((t) => t && typeof t.text === 'string').map((t) => ({ text: t.text, enabled: t.enabled !== false })) : DEFAULT_WORDING.terms.map((t) => ({ ...t })),
    provisional: str(s.provisional, DEFAULT_WORDING.provisional),
    acceptance_window: str(s.acceptance_window, DEFAULT_WORDING.acceptance_window),
    sign_off: Array.isArray(s.sign_off) && s.sign_off.length === 3 && s.sign_off.every((x) => typeof x === 'string' && x.trim()) ? s.sign_off : DEFAULT_WORDING.sign_off,
    acceptance_label: str(s.acceptance_label, DEFAULT_WORDING.acceptance_label),
    acceptance_statement: str(s.acceptance_statement, DEFAULT_WORDING.acceptance_statement),
  };
}

/** Every text in the wording, with a name for error messages. */
export function wordingTexts(w: Wording): { name: string; text: string }[] {
  return [
    { name: 'Greeting', text: w.greeting },
    { name: 'Heading', text: w.heading },
    { name: 'Introduction', text: w.intro },
    { name: 'Terms introduction', text: w.terms_intro },
    ...w.terms.map((t, i) => ({ name: `Term ${i + 1}`, text: t.text })),
    { name: 'Provisional paragraph', text: w.provisional },
    { name: 'Acceptance window', text: w.acceptance_window },
    ...w.sign_off.map((t, i) => ({ name: `Sign-off line ${i + 1}`, text: t })),
    { name: 'Acceptance label', text: w.acceptance_label },
    { name: 'Acceptance statement', text: w.acceptance_statement },
  ];
}

/** Problems that stop a wording from being saved. */
export function wordingProblems(w: Wording): string[] {
  const out: string[] = [];
  for (const { name, text } of wordingTexts(w)) {
    if (text.length > 1200) out.push(`${name} is too long.`);
    const bad = unknownTokens(text);
    if (bad.length) out.push(`${name} uses unknown fields: ${bad.join(', ')}.`);
    if (hasLongDash(text)) out.push(`${name} has a long dash. Use a hyphen.`);
  }
  if (w.terms.length > 20) out.push('Use at most 20 terms.');
  return out;
}

export interface OfferValuesInput {
  company: { name: string; email: string | null; phone: string | null; address: string | null; website: string | null };
  candidate: { name: string; email: string; address: string };
  fields: {
    position: string;
    comp_label: string;
    comp_amount: number;
    joining_date: string;
    working_days_hours: string;
    probation_months: number;
    notice_days: number;
    acceptance_days: number;
    issue_date: string;
    signatory_name: string;
    signatory_title: string;
  };
}

/** Token values. With `placeholders`, missing company details show as [company email] so a draft can still be previewed. */
export function offerValues(i: OfferValuesInput, opts: { placeholders?: boolean } = {}): Record<OfferToken, string> {
  const ph = (v: string | null | undefined, label: string) => (v?.trim() ? v.trim() : opts.placeholders ? `[${label}]` : '');
  return {
    company_name: i.company.name,
    company_email: ph(i.company.email, 'company email'),
    company_phone: ph(i.company.phone, 'company phone'),
    company_address: ph(i.company.address, 'company address'),
    company_website: ph(i.company.website, 'company website'),
    candidate_name: i.candidate.name,
    candidate_email: i.candidate.email,
    candidate_address: i.candidate.address,
    position: i.fields.position,
    comp_label: i.fields.comp_label.toLowerCase(),
    comp_amount: i.fields.comp_amount > 0 ? formatRupees(i.fields.comp_amount) : '',
    joining_date: formatLongDate(i.fields.joining_date),
    working_days_hours: i.fields.working_days_hours,
    probation_period: probationPeriod(i.fields.probation_months),
    notice_days: String(i.fields.notice_days),
    acceptance_days: String(i.fields.acceptance_days),
    issue_date: formatLongDate(i.fields.issue_date),
    signatory_name: ph(i.fields.signatory_name, 'signatory name'),
    signatory_title: ph(i.fields.signatory_title, 'signatory title'),
  };
}

export function fillTokens(text: string, v: Partial<Record<string, string>>): string {
  return text.replace(TOKEN_RE, (_m, k: string) => v[k] ?? '');
}

/** Terms that use a value which is empty. Reported by name at save or send time. */
export function termsWithMissingValues(w: Wording, v: Partial<Record<string, string>>): string[] {
  const out: string[] = [];
  w.terms.forEach((t, i) => {
    if (!t.enabled) return;
    const empty = tokensIn(t.text).filter((k) => !(v[k] ?? '').trim());
    if (empty.length) out.push(`Term ${i + 1} ("${t.text.slice(0, 40)}") needs: ${empty.join(', ')}`);
  });
  return out;
}

/** Other texts with empty values. */
export function textsWithMissingValues(w: Wording, v: Partial<Record<string, string>>): string[] {
  const out: string[] = [];
  for (const { name, text } of wordingTexts(w)) {
    if (name.startsWith('Term ')) continue;
    const empty = tokensIn(text).filter((k) => !(v[k] ?? '').trim());
    if (empty.length) out.push(`${name} needs: ${empty.join(', ')}`);
  }
  return out;
}

export interface Segment {
  text: string;
  bold?: boolean;
  sup?: boolean;
}

const ALWAYS_BOLD = new Set<string>(['position', 'joining_date', 'working_days_hours', 'probation_period']);

/** Splits "05th December, 2026" so the suffix can be drawn small and raised. */
function dateSegments(value: string, bold: boolean): Segment[] {
  const m = /^(\d{1,2})(st|nd|rd|th)(\s.*)$/.exec(value);
  if (!m) return [{ text: value, bold }];
  return [{ text: m[1]!, bold }, { text: m[2]!, bold, sup: true }, { text: m[3]!, bold }];
}

/** A wording text as styled segments. candidate_name is bold only where `boldName` is set (greeting, acceptance statement). */
export function toSegments(text: string, v: Partial<Record<string, string>>, opts: { boldName?: boolean; allBold?: boolean } = {}): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN_RE)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index), bold: opts.allBold });
    const key = m[1]!;
    const value = v[key] ?? '';
    const bold = !!opts.allBold || ALWAYS_BOLD.has(key) || (key === 'candidate_name' && !!opts.boldName);
    if (key === 'joining_date' || key === 'issue_date') out.push(...dateSegments(value, bold));
    else out.push({ text: value, bold });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), bold: opts.allBold });
  return out.filter((s) => s.text !== '');
}
