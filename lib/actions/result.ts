import { z } from 'zod';
import { AuthorityError } from '@/lib/auth/permissions';

/** Every Server Action returns this shape so the UI can show a toast. */
export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string; fieldErrors?: Record<string, string> };

export function ok<T>(data: T): ActionResult<T> {
  return { ok: true, data };
}

export function fail(error: string, fieldErrors?: Record<string, string>): ActionResult<never> {
  return fieldErrors ? { ok: false, error, fieldErrors } : { ok: false, error };
}

/** zod's built-in messages ("Too big: expected string to have <=120 characters") are for developers. */
const RAW_ZOD = /^(Too (big|small)|Invalid|Expected|Unrecognized|Required$)/;

/** One plain-English sentence for a zod issue. Custom messages from our schemas pass through unchanged. */
export function humanIssue(issue: z.core.$ZodIssue): string {
  if (issue.message && !RAW_ZOD.test(issue.message)) return issue.message;
  const i = issue as z.core.$ZodIssue & { origin?: string; maximum?: number | bigint; minimum?: number | bigint; format?: string };
  switch (i.code) {
    case 'too_big':
      if (i.origin === 'string') return `Use ${String(i.maximum)} characters or fewer.`;
      if (i.origin === 'array') return `Choose ${String(i.maximum)} or fewer.`;
      return `Use a number no bigger than ${String(i.maximum)}.`;
    case 'too_small':
      if (i.origin === 'string') return Number(i.minimum) <= 1 ? 'This field is required.' : `Use at least ${String(i.minimum)} characters.`;
      if (i.origin === 'array') return `Choose at least ${String(i.minimum)}.`;
      return `Use a number of at least ${String(i.minimum)}.`;
    case 'invalid_format':
      if (i.format === 'email') return 'Enter a valid email address.';
      if (i.format === 'url') return 'Enter a full link starting with https://.';
      if (i.format === 'uuid') return 'That item no longer exists. Reload the page.';
      return 'Check the format of this field.';
    case 'invalid_value':
      return 'Choose one of the options in the list.';
    case 'invalid_type':
      return 'This field is required.';
    default:
      return 'Check this field and try again.';
  }
}

export function fromZodError(error: z.ZodError): ActionResult<never> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.') || 'form';
    if (!fieldErrors[key]) fieldErrors[key] = humanIssue(issue);
  }
  const messages = Object.values(fieldErrors);
  // One problem: say it. Several: point at the form, each field shows its own message.
  return fail(messages.length === 1 ? messages[0]! : 'Please fix the highlighted fields.', fieldErrors);
}

/** Turns thrown errors into a safe message. Authority errors keep their exact wording. */
export function fromUnknownError(err: unknown): ActionResult<never> {
  if (err instanceof AuthorityError) return fail(err.message);
  if (err instanceof Error && (err as { userFacing?: boolean }).userFacing) return fail(err.message);
  console.error(err);
  return fail('Something went wrong. Nothing was changed. Please try again.');
}
