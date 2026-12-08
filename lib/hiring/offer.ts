import { z } from 'zod';
import { renderTemplate } from '@/lib/hiring/mergeFields';

export const offerFields = z.object({
  job_title: z.string().trim().min(1, 'Add the job title.').max(120),
  ctc: z.string().trim().min(1, 'Add the CTC.').max(60),
  joining_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a joining date.'),
  location: z.string().trim().min(1, 'Add the location.').max(120),
  reporting_to: z.string().trim().min(1, 'Add who they report to.').max(120),
  probation: z.string().trim().min(1, 'Add the probation period.').max(60),
  expiry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick an expiry date.'),
});
export type OfferFields = z.infer<typeof offerFields>;

/** The letter text from the editable template. Missing fields are reported, never printed as {{field}}. */
export function renderOffer(
  template: string,
  f: OfferFields,
  ctx: { candidateName: string; companyName: string; senderName: string },
): { text: string; missing: string[] } {
  return renderTemplate(template, {
    candidate_name: ctx.candidateName,
    company_name: ctx.companyName,
    sender_name: ctx.senderName,
    job_title: f.job_title,
    ctc: f.ctc,
    joining_date: f.joining_date,
    location: f.location,
    reporting_to: f.reporting_to,
    probation: f.probation,
    expiry_date: f.expiry_date,
  });
}

export const OFFER_TRANSITIONS: Record<string, string[]> = {
  Draft: ['Pending approval', 'Withdrawn'],
  'Pending approval': ['Approved', 'Draft', 'Withdrawn'],
  Approved: ['Sent', 'Withdrawn'],
  Sent: ['Accepted', 'Declined', 'Expired', 'Withdrawn'],
};
export const canTransition = (from: string, to: string) => (OFFER_TRANSITIONS[from] ?? []).includes(to);
