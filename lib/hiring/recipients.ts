import { composeEmail, type ComposeTemplate } from '@/lib/hiring/compose';
import type { EmailBrand } from '@/lib/hiring/emailHtml';
import { firstName } from '@/lib/hiring/mergeFields';

export interface RecipientInput {
  applicationId: string;
  candidateName: string;
  email: string | null;
  tags: string[];
  status: string;
  openingTitle: string;
  interviewRound?: string | null;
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
  /** Plain-text version of the full email. */
  body: string;
  html: string;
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
    interview_round: r.interviewRound ?? null,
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
  tpl: ComposeTemplate,
  ctx: { companyName: string; senderName: string; brand: EmailBrand },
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
    const c = composeEmail(tpl, values, ctx.brand);
    if (!c.ok) {
      excluded.push({ applicationId: r.applicationId, name: r.candidateName, reason: 'Missing merge value', detail: c.missing.join(', ') });
      continue;
    }
    send.push({ applicationId: r.applicationId, name: r.candidateName, to: email, subject: c.subject, body: c.text, html: c.html });
  }
  return { send, excluded };
}
