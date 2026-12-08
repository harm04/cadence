import { renderTemplate, firstName } from '@/lib/hiring/mergeFields';

export interface RecipientInput {
  applicationId: string;
  candidateName: string;
  email: string | null;
  tags: string[];
  status: string;
  openingTitle: string;
  interviewAt?: string | null;
  interviewLink?: string | null;
  offerLink?: string | null;
}

export type ExcludeReason = 'No email address' | 'Email bounced or marked as spam' | 'Already rejected' | 'Missing merge value';

export interface PlannedRecipient {
  applicationId: string;
  name: string;
  to: string;
  subject: string;
  body: string;
}
export interface ExcludedRecipient {
  applicationId: string;
  name: string;
  reason: ExcludeReason;
  detail?: string;
}

export const BOUNCE_TAG = 'email-bounced';

export function mergeValues(r: RecipientInput, ctx: { companyName: string; senderName: string }): Record<string, string | null> {
  return {
    candidate_first_name: firstName(r.candidateName),
    candidate_name: r.candidateName,
    opening_title: r.openingTitle,
    interview_datetime: r.interviewAt ?? null,
    interview_link: r.interviewLink ?? null,
    company_name: ctx.companyName,
    sender_name: ctx.senderName,
    offer_link: r.offerLink ?? null,
  };
}

/** Splits recipients into those who get the email and those excluded, each with a reason shown at the confirm step. */
export function planRecipients(
  recipients: readonly RecipientInput[],
  tpl: { subject: string; body: string },
  ctx: { companyName: string; senderName: string },
  opts: { allowRejected?: boolean } = {},
): { send: PlannedRecipient[]; excluded: ExcludedRecipient[] } {
  const send: PlannedRecipient[] = [];
  const excluded: ExcludedRecipient[] = [];
  const seen = new Set<string>();
  for (const r of recipients) {
    const email = r.email?.trim().toLowerCase() ?? '';
    if (!email) {
      excluded.push({ applicationId: r.applicationId, name: r.candidateName, reason: 'No email address' });
      continue;
    }
    if (r.tags.includes(BOUNCE_TAG)) {
      excluded.push({ applicationId: r.applicationId, name: r.candidateName, reason: 'Email bounced or marked as spam' });
      continue;
    }
    if (r.status === 'Rejected' && !opts.allowRejected) {
      excluded.push({ applicationId: r.applicationId, name: r.candidateName, reason: 'Already rejected' });
      continue;
    }
    if (seen.has(email)) continue;
    seen.add(email);
    const values = mergeValues(r, ctx);
    const subject = renderTemplate(tpl.subject, values);
    const body = renderTemplate(tpl.body, values);
    const missing = [...new Set([...subject.missing, ...body.missing])];
    if (missing.length) {
      excluded.push({ applicationId: r.applicationId, name: r.candidateName, reason: 'Missing merge value', detail: missing.join(', ') });
      continue;
    }
    send.push({ applicationId: r.applicationId, name: r.candidateName, to: email, subject: subject.text, body: body.text });
  }
  return { send, excluded };
}
