/** Shown when a client's portal email is really a team member's email. */
export const STAFF_PORTAL_EMAIL_ERROR = "This email belongs to a team member. Use the client's own email.";

/** True when the email matches any team member's work email (case-insensitive). Pure, so it is tested. */
export function isStaffEmail(email: string, staffEmails: Iterable<string>): boolean {
  const e = email.trim().toLowerCase();
  if (!e) return false;
  for (const s of staffEmails) if (s.trim().toLowerCase() === e) return true;
  return false;
}
