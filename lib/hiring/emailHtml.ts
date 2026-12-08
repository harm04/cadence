/**
 * One renderer for every hiring email: the preview in Settings and the message that is sent both come from here.
 * Pure (no server-only imports) so client components can call it. Table layout, inline styles, no scripts, no remote CSS.
 */
export interface EmailBrand {
  companyName: string;
  logoUrl: string | null;
  address: string | null;
  website: string | null;
}

export interface RenderEmailInput {
  subject: string;
  heading?: string | null;
  /** Plain text with merge fields already filled. Blank line starts a paragraph, a single newline is a line break. */
  body: string;
  button?: { label: string; url: string } | null;
  preheader?: string | null;
  brand: EmailBrand;
}

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const FONT = "Arial, Helvetica, sans-serif";

function safeUrl(u: string): string | null {
  return /^https?:\/\/[^\s<>"']+$/i.test(u.trim()) ? u.trim() : null;
}

/** Escapes a line and turns any http(s) address in it into a link. */
function lineHtml(line: string): string {
  let out = '';
  let last = 0;
  for (const m of line.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    let url = m[0];
    // a full stop or comma after the address is punctuation, not part of it
    const trail = /[.,;:!?)]+$/.exec(url)?.[0] ?? '';
    url = url.slice(0, url.length - trail.length);
    out += esc(line.slice(last, m.index)) + `<a href="${esc(url)}" style="color:#111111;text-decoration:underline;word-break:break-all;">${esc(url)}</a>` + esc(trail);
    last = m.index! + m[0].length;
  }
  return out + esc(line.slice(last));
}

export function bodyToHtml(body: string): string {
  const paras = body.replace(/\r\n?/g, '\n').trim().split(/\n{2,}/);
  return paras
    .map((p) => `<p style="margin:0 0 16px 0;font-family:${FONT};font-size:15px;line-height:1.55;color:#111111;">${p.split('\n').map(lineHtml).join('<br>')}</p>`)
    .join('');
}

export function footerLines(brand: EmailBrand): string[] {
  return [brand.companyName, ...(brand.address ? brand.address.split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : []), ...(brand.website ? [brand.website] : [])].filter(Boolean);
}

export function renderEmail(input: RenderEmailInput): { html: string; text: string } {
  const { brand } = input;
  const heading = input.heading?.trim() || '';
  const btnUrl = input.button ? safeUrl(input.button.url) : null;
  const button = input.button && btnUrl && input.button.label.trim() ? { label: input.button.label.trim(), url: btnUrl } : null;
  const logoOk = brand.logoUrl && safeUrl(brand.logoUrl);
  const top = logoOk
    ? `<img src="${esc(brand.logoUrl as string)}" alt="${esc(brand.companyName)}" height="40" style="display:block;height:40px;width:auto;border:0;outline:none;">`
    : `<div style="font-family:${FONT};font-size:18px;font-weight:bold;color:#111111;">${esc(brand.companyName)}</div>`;
  const foot = footerLines(brand);
  const footHtml = foot
    .map((l, i) => `<div style="font-family:${FONT};font-size:12px;line-height:1.5;color:#6b6b6b;${i === 0 ? 'font-weight:bold;' : ''}">${esc(l)}</div>`)
    .join('');
  const pre = input.preheader?.trim() ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${esc(input.preheader.trim())}</div>` : '';
  const btnHtml = button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 16px 0;"><tr><td style="background:#111111;border-radius:4px;"><a href="${esc(button.url)}" style="display:inline-block;padding:12px 22px;font-family:${FONT};font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:4px;">${esc(button.label)}</a></td></tr></table>` +
      `<p style="margin:0 0 16px 0;font-family:${FONT};font-size:12px;line-height:1.5;color:#6b6b6b;">If the button does not work, copy this link: <a href="${esc(button.url)}" style="color:#6b6b6b;word-break:break-all;">${esc(button.url)}</a></p>`
    : '';
  const html =
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><title>${esc(input.subject)}</title>` +
    `<style>@media only screen and (max-width:620px){.pad{padding:20px 16px !important;}}</style></head>` +
    `<body style="margin:0;padding:0;background:#f4f4f4;">${pre}` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f4f4;"><tr><td align="center" style="padding:24px 12px;">` +
    `<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #e5e5e5;"><tr><td class="pad" style="padding:28px 32px;">` +
    `<div style="padding-bottom:20px;">${top}</div>` +
    (heading ? `<h1 style="margin:0 0 16px 0;font-family:${FONT};font-size:22px;line-height:1.3;font-weight:bold;color:#111111;">${esc(heading)}</h1>` : '') +
    bodyToHtml(input.body) +
    btnHtml +
    `<div style="border-top:1px solid #e5e5e5;margin-top:24px;padding-top:16px;">${footHtml}</div>` +
    `</td></tr></table></td></tr></table></body></html>`;
  const textParts = [heading, input.body.trim(), button ? `${button.label}: ${button.url}` : ''].filter(Boolean);
  const text = `${textParts.join('\n\n')}\n\n--\n${foot.join('\n')}\n`;
  return { html, text };
}
