/**
 * What the Today approvals list says about the Lead step (QA round 2, item 3).
 * A task whose owners are all Admins has no Lead step, so it is ready for
 * Admin approval as soon as proof is attached. Every other task needs the
 * Lead to approve first.
 */
export function leadStepNote(a: { lead: string | null; skipsLead: boolean }): string {
  if (a.lead === 'Approved') return 'Lead approved';
  if (a.skipsLead) return 'No Lead step (Admin task)';
  return 'Lead step pending';
}

export const APPROVALS_NOTE =
  'Proof is attached and the Lead step is done or not needed. Each row says which. Approving marks the Tracker cell Done.';
