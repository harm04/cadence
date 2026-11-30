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

export function fromZodError(error: z.ZodError): ActionResult<never> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.') || 'form';
    if (!fieldErrors[key]) fieldErrors[key] = issue.message;
  }
  return fail('Please fix the highlighted fields.', fieldErrors);
}

/** Turns thrown errors into a safe message. Authority errors keep their exact wording. */
export function fromUnknownError(err: unknown): ActionResult<never> {
  if (err instanceof AuthorityError) return fail(err.message);
  console.error(err);
  return fail('Something went wrong. Nothing was changed. Please try again.');
}
