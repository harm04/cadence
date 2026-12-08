import { renderEmail, type EmailBrand } from '@/lib/hiring/emailHtml';
import { renderTemplate } from '@/lib/hiring/mergeFields';

export interface ComposeTemplate {
  subject: string;
  body: string;
  heading?: string | null;
  button_label?: string | null;
  button_link?: string | null;
}

export type Composed = { ok: true; subject: string; text: string; html: string } | { ok: false; missing: string[] };

/**
 * The single way an email is built: merge fields into subject, heading, body and button link, then render.
 * A template whose fields have no value for this person is not composed (the caller reports the missing fields).
 */
export function composeEmail(tpl: ComposeTemplate, values: Partial<Record<string, string | null | undefined>>, brand: EmailBrand): Composed {
  const subject = renderTemplate(tpl.subject, values);
  const body = renderTemplate(tpl.body, values);
  const heading = tpl.heading ? renderTemplate(tpl.heading, values) : { text: '', missing: [] as string[] };
  const missing = new Set([...subject.missing, ...body.missing, ...heading.missing]);
  let button: { label: string; url: string } | null = null;
  if (tpl.button_label && tpl.button_link) {
    const url = values[tpl.button_link];
    if (!url || !String(url).trim()) missing.add(tpl.button_link);
    else button = { label: renderTemplate(tpl.button_label, values).text, url: String(url) };
  }
  if (missing.size) return { ok: false, missing: [...missing] };
  const { html, text } = renderEmail({ subject: subject.text, heading: heading.text, body: body.text, button, preheader: subject.text, brand });
  return { ok: true, subject: subject.text, text, html };
}
