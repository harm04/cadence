import { z } from 'zod';

const isoDate = (msg: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, msg);
const noDash = (s: string) => !/[\u2013\u2014]/.test(s);

export const offerFields = z.object({
  position: z.string().trim().min(1, 'Add the position.').max(120),
  candidate_address: z.string().trim().min(1, 'Add the candidate address.').max(300),
  comp_label: z.enum(['Stipend', 'Salary']),
  comp_amount: z.number().int('Use whole rupees.').min(1, 'Add the amount.').max(1_000_000_000),
  joining_date: isoDate('Pick a joining date.'),
  working_days_hours: z.string().trim().min(1, 'Add the working days and hours.').max(200).refine(noDash, 'Use a hyphen, not a long dash.'),
  probation_months: z.number().int().min(0).max(24),
  notice_days: z.number().int().min(0).max(365),
  acceptance_days: z.number().int().min(1).max(60),
  issue_date: isoDate('Pick an issue date.'),
  expiry_date: isoDate('Pick an expiry date.'),
  signatory_name: z.string().trim().min(1, 'Add the signatory name.').max(120),
  signatory_title: z.string().trim().min(1, 'Add the signatory title.').max(120),
});
export type OfferFields = z.infer<typeof offerFields>;

/** Round 10 stored a different shape. Old offers are read through this so they still open; new saves use offerFields. */
export function normaliseOfferFields(raw: unknown): Partial<OfferFields> & { legacy?: boolean } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
  if ('job_title' in r || 'ctc' in r) {
    const digits = (str(r.ctc) ?? '').replace(/[^\d]/g, '');
    return {
      legacy: true,
      position: str(r.job_title),
      comp_label: 'Salary',
      comp_amount: digits ? Number(digits) : undefined,
      joining_date: str(r.joining_date),
      expiry_date: str(r.expiry_date),
    };
  }
  const num = (v: unknown) => (typeof v === 'number' ? v : undefined);
  return {
    position: str(r.position),
    candidate_address: str(r.candidate_address),
    comp_label: r.comp_label === 'Salary' || r.comp_label === 'Stipend' ? r.comp_label : undefined,
    comp_amount: num(r.comp_amount),
    joining_date: str(r.joining_date),
    working_days_hours: str(r.working_days_hours),
    probation_months: num(r.probation_months),
    notice_days: num(r.notice_days),
    acceptance_days: num(r.acceptance_days),
    issue_date: str(r.issue_date),
    expiry_date: str(r.expiry_date),
    signatory_name: str(r.signatory_name),
    signatory_title: str(r.signatory_title),
  };
}

export const OFFER_TRANSITIONS: Record<string, string[]> = {
  Draft: ['Pending approval', 'Withdrawn'],
  'Pending approval': ['Approved', 'Draft', 'Withdrawn'],
  Approved: ['Sent', 'Withdrawn'],
  Sent: ['Accepted', 'Declined', 'Expired', 'Withdrawn'],
};
export const canTransition = (from: string, to: string) => (OFFER_TRANSITIONS[from] ?? []).includes(to);
