export interface SenderState {
  provider?: 'resend' | 'smtp';
  from_email: string | null;
  domain_status: 'not_set' | 'pending' | 'verified' | 'failed';
}

export class SenderNotVerifiedError extends Error {
  readonly code = 'SENDER_NOT_VERIFIED';
  readonly userFacing = true;
  constructor() {
    super('Hiring emails are off until a hiring sender is verified. Open Hiring settings.');
    this.name = 'SenderNotVerifiedError';
  }
}

export const SENDER_BANNER = 'Hiring emails are off until a hiring sender is verified. Open Hiring settings.';

export function senderReady(s: SenderState | null | undefined): boolean {
  return !!s && s.domain_status === 'verified' && !!s.from_email;
}

export function assertSenderVerified(s: SenderState | null | undefined): asserts s is SenderState {
  if (!senderReady(s)) throw new SenderNotVerifiedError();
}

export function domainOf(email: string | null | undefined): string {
  return (email ?? '').split('@')[1]?.toLowerCase() ?? '';
}

/** A new address on a different domain must be verified again; the same domain stays verified. */
export function statusAfterChange(prev: SenderState, nextEmail: string, opts: { passwordChanged?: boolean; providerChanged?: boolean } = {}): SenderState['domain_status'] {
  if (!nextEmail) return 'not_set';
  // Google SMTP is verified by a real login and test message, so a new address or password starts again.
  if ((prev.provider ?? 'resend') === 'smtp' || opts.providerChanged) {
    if (opts.providerChanged || opts.passwordChanged) return 'pending';
    return prev.domain_status === 'verified' && (prev.from_email ?? '').toLowerCase() === nextEmail.toLowerCase() ? 'verified' : 'pending';
  }
  return prev.domain_status === 'verified' && domainOf(prev.from_email) === domainOf(nextEmail) ? 'verified' : 'pending';
}
