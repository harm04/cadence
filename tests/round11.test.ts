import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import nodemailer from 'nodemailer';
import { simpleParser } from 'mailparser';
import { PDFParse } from 'pdf-parse';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { composeEmail } from '@/lib/hiring/compose';
import { renderEmail, type EmailBrand } from '@/lib/hiring/emailHtml';
import { funnel } from '@/lib/hiring/analytics';
import { MERGE_FIELDS, MERGE_LABELS, SAMPLE_VALUES, unknownFields } from '@/lib/hiring/mergeFields';
import { normaliseOfferFields, offerFields } from '@/lib/hiring/offer';
import { addDaysIso, formatLongDate, formatRupees, indianGrouping, offerFileName, ordinalSuffix, safeFilePart, todayIst } from '@/lib/hiring/offerFormat';
import { buildOfferPdf, type OfferPdfInput } from '@/lib/hiring/offerPdf';
import { DEFAULT_WORDING, OFFER_TOKENS, offerValues, resolveWording, toSegments, wordingProblems } from '@/lib/hiring/offerWording';
import { smtpAllowance, SMTP_DAILY_LIMIT, contentTypeFor, smtpErrorMessage, smtpMessage } from '@/lib/hiring/sender';
import { assertSenderVerified, senderReady, statusAfterChange } from '@/lib/hiring/senderGate';
import { DEFAULT_STAGES, SYSTEM_KEYS, TEMPLATE_DEFAULTS } from '@/lib/hiring/templateDefaults';
import { checkImage, imageInfo } from '@/lib/hiring/imageInfo';
import { buildIcs } from '@/lib/hiring/ics';
import { LEGACY_SEEDS } from './fixtures/legacyTemplateSeeds';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const LONG_DASH = /[\u2013\u2014]/;
const brand: EmailBrand = { companyName: 'Sample Company', logoUrl: null, address: 'Line one\nLine two', website: 'https://example.com' };

describe('emailHtml', () => {
  const base = { subject: 'Hello', heading: 'Your interview', body: 'Hi Asha,\n\nWhen: Monday\nWhere: https://example.com/meet/x\n\nRegards', brand };
  it('is table based with inline styles, a plain-text twin and a footer', () => {
    const { html, text } = renderEmail(base);
    expect(html).toContain('role="presentation"');
    expect(html).toContain('max-width:600px');
    expect(html).toContain('<h1');
    expect(html).toContain('Sample Company');
    expect(html).toContain('Line one');
    expect(html).toContain('https://example.com');
    expect(html).toContain('<a href="https://example.com/meet/x"');
    expect(html).not.toMatch(/<script|<link|<img|javascript:/i);
    expect(text.startsWith('Your interview\n\nHi Asha,')).toBe(true);
    expect(text).toContain('Sample Company\nLine one\nLine two\nhttps://example.com');
    expect(LONG_DASH.test(html + text)).toBe(false);
  });
  it('shows the company name when there is no logo, and an image when there is one', () => {
    expect(renderEmail(base).html).not.toContain('<img');
    const withLogo = renderEmail({ ...base, brand: { ...brand, logoUrl: 'https://app.example.com/api/hiring/brand/logo?v=1' } }).html;
    expect(withLogo).toContain('<img src="https://app.example.com/api/hiring/brand/logo?v=1"');
    expect(withLogo).toContain('alt="Sample Company"');
  });
  it('escapes hostile values', () => {
    const { html } = renderEmail({ ...base, body: 'Hi <script>alert(1)</script> "Asha" & O\'Neil', heading: '<b>x</b>', brand: { ...brand, companyName: '<i>Co</i>' } });
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&quot;Asha&quot; &amp; O&#39;Neil');
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).toContain('&lt;i&gt;Co&lt;/i&gt;');
  });
  it('adds a button with a copy-link fallback and a text line', () => {
    const { html, text } = renderEmail({ ...base, button: { label: 'View and accept offer', url: 'https://example.com/offer/sample' } });
    expect(html).toContain('background:#111111');
    expect(html).toContain('border-radius:4px');
    expect(html).toContain('If the button does not work, copy this link');
    expect(text).toContain('View and accept offer: https://example.com/offer/sample');
  });
  it('refuses a button link that is not http(s)', () => {
    const { html } = renderEmail({ ...base, button: { label: 'Go', url: 'javascript:alert(1)' } });
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('>Go<');
  });
});

describe('compose and preview equals send', () => {
  const tpl = TEMPLATE_DEFAULTS.find((d) => d.key === 'offer')!;
  it('builds the same html for the preview and for the sender', async () => {
    const preview = composeEmail(tpl, SAMPLE_VALUES, brand);
    const sent = composeEmail(tpl, SAMPLE_VALUES, brand);
    expect(preview.ok && sent.ok).toBe(true);
    if (!preview.ok || !sent.ok) return;
    expect(preview.html).toBe(sent.html);
    const msg = smtpMessage('Sample <sender@example.com>', null, { to: 'candidate@example.com', subject: sent.subject, text: sent.text, html: sent.html });
    expect(msg.html).toBe(preview.html);
    expect(msg.text).toBe(preview.text);
  });
  it('leaves out a recipient whose button link has no value', () => {
    const r = composeEmail(tpl, { ...SAMPLE_VALUES, offer_link: null }, brand);
    expect(r).toEqual({ ok: false, missing: expect.arrayContaining(['offer_link']) });
  });
  it('escapes a hostile candidate name in the final email', () => {
    const r = composeEmail(TEMPLATE_DEFAULTS[0]!, { ...SAMPLE_VALUES, candidate_first_name: '<script>x</script>"', candidate_name: '<b>' }, brand);
    expect(r.ok && r.html.includes('<script>x')).toBe(false);
  });
});

describe('built-in templates', () => {
  it('have keys, descriptions, known fields, no long dashes, no company names', () => {
    expect(TEMPLATE_DEFAULTS.map((d) => d.key)).toEqual([...SYSTEM_KEYS]);
    for (const d of TEMPLATE_DEFAULTS) {
      const all = [d.subject, d.heading, d.body, d.button_label ?? '', d.description].join('\n');
      expect(unknownFields(all)).toEqual([]);
      expect(LONG_DASH.test(all)).toBe(false);
      expect(!!d.button_label).toBe(!!d.button_link);
      expect(d.description.length).toBeGreaterThan(10);
    }
    const offer = TEMPLATE_DEFAULTS.filter((d) => d.kind === 'offer');
    for (const d of offer) {
      expect(d.body).toContain('{{offer_link}}');
      expect(d.button_label).toBe('View and accept offer');
      expect(d.button_link).toBe('offer_link');
    }
    expect(TEMPLATE_DEFAULTS[0]!.body).toContain('{{interview_round}}');
  });
  it('every merge field has a label and a sample', () => {
    for (const f of MERGE_FIELDS) {
      expect(MERGE_LABELS[f]).toBeTruthy();
      expect(SAMPLE_VALUES[f]).toBeTruthy();
    }
    expect(MERGE_FIELDS).toContain('interview_round');
  });
  it('migration 008 carries the same wording as the code', () => {
    const sql = read('supabase/migrations/008_hiring_round11.sql');
    const m = /\$defaults\$(\[.*?\])\$defaults\$/s.exec(sql);
    expect(m).not.toBeNull();
    const rows = JSON.parse(m![1]!) as { key: string; subject: string; heading: string; body: string; button_label: string | null; button_link: string | null }[];
    expect(rows.map((r) => r.key)).toEqual(TEMPLATE_DEFAULTS.map((d) => d.key));
    for (const r of rows) {
      const d = TEMPLATE_DEFAULTS.find((x) => x.key === r.key)!;
      expect({ s: r.subject, h: r.heading, b: r.body, l: r.button_label, k: r.button_link }).toEqual({ s: d.subject, h: d.heading, b: d.body, l: d.button_label, k: d.button_link });
    }
    const legacy = /\$legacy\$(\[.*?\])\$legacy\$/s.exec(sql);
    expect(JSON.parse(legacy![1]!)).toEqual(JSON.parse(JSON.stringify(LEGACY_SEEDS)));
    expect(sql).toContain("kind in ('applied','screen','interview','offer','hired','rejected')");
  });
  it('schema.sql carries the round 11 migration', () => {
    const sql = read('supabase/schema.sql');
    const mig = read('supabase/migrations/008_hiring_round11.sql');
    expect(sql.endsWith(mig)).toBe(true);
  });
});

describe('Google SMTP message', () => {
  it('builds From, Reply-To, multipart text and html, and typed attachments', async () => {
    const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
    const pdf = Buffer.from('%PDF-1.7\nsample');
    const ics = Buffer.from(buildIcs({ uid: 'u@x', sequence: 0, method: 'REQUEST', start: new Date('2030-01-01T10:00:00Z'), durationMin: 30, summary: 'S', description: 'D', organizer: { email: 'sender@example.com' }, attendees: [{ email: 'candidate@example.com' }] }));
    const info = await transport.sendMail(
      smtpMessage('Sample Team <sender@example.com>', 'reply@example.com', {
        to: 'candidate@example.com',
        subject: 'Interview for Sample Role',
        text: 'plain',
        html: '<p>html</p>',
        attachments: [
          { filename: 'Offer-Letter-Asha-Sample.pdf', content: pdf },
          { filename: 'invite.ics', content: ics },
        ],
      }),
    );
    const raw = (info as unknown as { message: Buffer }).message;
    const parsed = await simpleParser(raw);
    expect(parsed.from?.text).toBe('"Sample Team" <sender@example.com>');
    expect(parsed.replyTo?.text).toBe('reply@example.com');
    expect(parsed.to).toBeTruthy();
    expect(parsed.subject).toBe('Interview for Sample Role');
    expect(parsed.text?.trim()).toBe('plain');
    expect(parsed.html).toBe('<p>html</p>');
    expect(raw.toString()).toMatch(/multipart\/mixed/);
    expect(raw.toString()).toMatch(/multipart\/alternative/);
    const types = parsed.attachments.map((a) => [a.filename, a.contentType]);
    expect(types).toContainEqual(['Offer-Letter-Asha-Sample.pdf', 'application/pdf']);
    expect(types).toContainEqual(['invite.ics', 'text/calendar']);
    expect(raw.toString()).toMatch(/method=REQUEST/i);
    expect(parsed.attachments.find((a) => a.filename?.endsWith('.pdf'))!.content.toString().startsWith('%PDF')).toBe(true);
  });
  it('reads the calendar METHOD for the content type', () => {
    expect(contentTypeFor('invite.ics', Buffer.from('BEGIN:VCALENDAR\r\nMETHOD:CANCEL\r\n'))).toBe('text/calendar; charset=utf-8; method=CANCEL');
    expect(contentTypeFor('invite.ics', Buffer.from('BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\n'))).toBe('text/calendar; charset=utf-8; method=REQUEST');
    expect(contentTypeFor('a.pdf', Buffer.from('x'))).toBe('application/pdf');
  });
  it('maps errors to plain messages with no secrets or server text', () => {
    const auth = smtpErrorMessage({ code: 'EAUTH', response: '535 5.7.8 Username and Password not accepted test-app-password-0000', responseCode: 535 });
    expect(auth).toBe('Google refused the login. Check the address and the app password.');
    expect(smtpErrorMessage({ code: 'ETIMEDOUT' })).toMatch(/connect/);
    expect(smtpErrorMessage({ responseCode: 550, response: '550 secret banner' })).toBe('The mail server rejected the message.');
    for (const m of [auth, smtpErrorMessage({ code: 'ESOCKET' }), smtpErrorMessage(new Error('boom test-app-password-0000'))]) expect(m).not.toContain('test-app-password-0000');
  });
  it('the daily limit holds the rest back', () => {
    expect(SMTP_DAILY_LIMIT).toBe(400);
    expect(smtpAllowance(0)).toBe(400);
    expect(smtpAllowance(399)).toBe(1);
    expect(smtpAllowance(400)).toBe(0);
    expect(smtpAllowance(900)).toBe(0);
  });
});

describe('sender gate for both types', () => {
  it('needs a verified status and an address, SMTP or Resend', () => {
    for (const provider of ['smtp', 'resend'] as const) {
      expect(senderReady({ provider, from_email: 'sender@example.com', domain_status: 'verified' })).toBe(true);
      expect(senderReady({ provider, from_email: 'sender@example.com', domain_status: 'pending' })).toBe(false);
      expect(() => assertSenderVerified({ provider, from_email: null, domain_status: 'verified' })).toThrow();
    }
  });
  it('SMTP goes back to pending when the address, password or type changes', () => {
    const v = { provider: 'smtp' as const, from_email: 'sender@example.com', domain_status: 'verified' as const };
    expect(statusAfterChange(v, 'sender@example.com')).toBe('verified');
    expect(statusAfterChange(v, 'other@example.com')).toBe('pending');
    expect(statusAfterChange(v, 'sender@example.com', { passwordChanged: true })).toBe('pending');
    expect(statusAfterChange({ ...v, provider: 'resend' as const }, 'sender@example.com', { providerChanged: true })).toBe('pending');
    expect(statusAfterChange(v, '')).toBe('not_set');
  });
});

describe('offer formatting', () => {
  it('groups digits the Indian way', () => {
    expect(indianGrouping(0)).toBe('0');
    expect(indianGrouping(999)).toBe('999');
    expect(indianGrouping(1000)).toBe('1,000');
    expect(indianGrouping(120000)).toBe('1,20,000');
    expect(indianGrouping(12345678)).toBe('1,23,45,678');
    expect(formatRupees(120000)).toBe('₹1,20,000/-');
  });
  it('writes dates with the right ordinal', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 24, 30, 31].map(ordinalSuffix)).toEqual(['st', 'nd', 'rd', 'th', 'th', 'th', 'th', 'st', 'nd', 'rd', 'th', 'th', 'st']);
    expect(formatLongDate('2026-12-05')).toBe('05th December, 2026');
    expect(formatLongDate('2026-01-01')).toBe('01st January, 2026');
    expect(formatLongDate('2026-03-12')).toBe('12th March, 2026');
    expect(formatLongDate('nope')).toBe('');
    expect(addDaysIso('2026-12-30', 3)).toBe('2027-01-02');
    expect(todayIst(new Date('2026-12-08T20:00:00Z'))).toBe('2026-12-09');
  });
  it('makes a safe file name', () => {
    expect(safeFilePart("Asha O'Neil / Sample")).toBe('Asha-O-Neil-Sample');
    expect(offerFileName('Asha Sample')).toBe('Offer-Letter-Asha-Sample.pdf');
    expect(offerFileName('अशा')).toBe('Offer-Letter-Candidate.pdf');
  });
});

const fields = { position: 'Sample Role', candidate_address: 'Flat 1, Sample Street, Sample City, Sample State 000000', comp_label: 'Stipend' as const, comp_amount: 120000, joining_date: '2026-12-05', working_days_hours: 'Monday to Friday, 10:00 am to 6:00 pm', probation_months: 2, notice_days: 15, acceptance_days: 2, issue_date: '2026-12-01', expiry_date: '2026-12-10', signatory_name: 'Sam Signer', signatory_title: 'Director' };
const settings = { companyName: 'Sample Company', company_email: 'sender@example.com', company_phone: '+00 00000 00000', company_address: 'Sample Address', company_website: 'https://example.com', wording: {} };
const input = (o: Partial<OfferPdfInput> = {}): OfferPdfInput => ({ fields, candidate: { name: 'Asha Sample', email: 'candidate@example.com' }, settings, logo: null, signature: null, ...o });

/** A small valid PNG made from bytes at test time (no image file is committed). */
async function samplePng(w = 120, h = 120): Promise<Buffer> {
  const { deflateSync } = await import('node:zlib');
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(Buffer.concat([t, data])));
    return Buffer.concat([len, t, data, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 4, 0x80)]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function textOf(buf: Buffer): Promise<{ text: string; pages: number }> {
  const p = new PDFParse({ data: new Uint8Array(buf) });
  const r = await p.getText();
  await p.destroy();
  return { text: r.text, pages: r.total };
}

describe('offer letter PDF', () => {
  it('is a 2 page A4 PDF with the fields filled and the rupee sign', async () => {
    const png = await samplePng();
    const buf = await buildOfferPdf(input({ logo: png, signature: png }));
    expect(buf.subarray(0, 4).toString()).toBe('%PDF');
    const doc = await PDFDocument.load(buf);
    expect(doc.getPageCount()).toBe(2);
    const { width, height } = doc.getPage(0).getSize();
    expect(Math.round(width * 100) / 100).toBe(595.28);
    expect(Math.round(height * 100) / 100).toBe(841.89);
    expect(doc.getTitle()).toBe('Offer letter');
    expect(doc.getAuthor()).toBe('Sample Company');
    const { text } = await textOf(buf);
    expect(text).toContain('OFFER LETTER');
    expect(text).toContain('Dear Asha Sample,');
    expect(text).toContain('₹1,20,000/-');
    expect(text).toContain('Sample Role');
    expect(text).toMatch(/05\s*th\s+December, 2026/);
    expect(text).toContain('Page 1 of 2');
    expect(text).toContain('Page 2 of 2');
    expect(text).toContain('Sample Company | sender@example.com');
    expect(text).toContain('Acceptance of Offer');
    expect(text).toContain('Sam Signer');
    expect(text).not.toMatch(/\{\{|\}\}/);
    expect(LONG_DASH.test(text)).toBe(false);
  });
  it('works with no logo and no signature', async () => {
    const buf = await buildOfferPdf(input());
    expect((await PDFDocument.load(buf)).getPageCount()).toBe(2);
    expect((await textOf(buf)).text).toContain('Sample Company');
  });
  it('wraps a long address and long working hours', async () => {
    const long = 'Flat 100, A very long sample street name that keeps going, Sample Locality, Sample City, Sample District, Sample State 000000, Sample Country';
    const buf = await buildOfferPdf(input({ fields: { ...fields, candidate_address: long, working_days_hours: 'Monday to Saturday, with flexible hours between 9:00 am and 8:00 pm depending on the project and the team that you join' } }));
    expect((await PDFDocument.load(buf)).getPageCount()).toBe(2);
    const t = (await textOf(buf)).text.replace(/\s+/g, ' ');
    expect(t).toContain('Sample Country');
    expect(t).toContain('that you join');
  });
  it('flows a very long list of terms to an extra page, then page 2 content', async () => {
    const terms = Array.from({ length: 6 }, (_, i) => ({ text: `Term number ${i + 1}: ${'The company may update this policy from time to time and the employee agrees to follow it. '.repeat(3)}`, enabled: true }));
    const buf = await buildOfferPdf(input({ settings: { ...settings, wording: { terms } } }));
    const doc = await PDFDocument.load(buf);
    expect(doc.getPageCount()).toBe(3);
    const { text } = await textOf(buf);
    expect(text).toContain('Page 3 of 3');
    expect(text).toContain('Term number 6');
    expect(text).toContain('Acceptance of Offer');
  });
  it('uses edited wording and leaves disabled terms out', async () => {
    const wording = resolveWording({ heading: 'Hello from {{company_name}}', terms: [{ text: 'Only term for {{position}}.', enabled: true }, { text: 'Hidden term.', enabled: false }] });
    const buf = await buildOfferPdf(input({ settings: { ...settings, wording } }));
    const t = (await textOf(buf)).text;
    expect(t).toContain('Hello from Sample Company');
    expect(t).toContain('Only term for');
    expect(t).not.toContain('Hidden term');
  });
  it('refuses to build when the wording needs a value that is empty, unless it is a draft preview', async () => {
    const s = { ...settings, company_phone: null };
    const w = { terms: [{ text: 'Call us on {{company_phone}}.', enabled: true }] };
    await expect(buildOfferPdf(input({ settings: { ...s, wording: w } }))).rejects.toThrow(/Term 1/);
    const buf = await buildOfferPdf(input({ settings: { ...s, wording: w }, placeholders: true }));
    expect((await textOf(buf)).text).toContain('[company phone]');
  });
});

describe('offer letter wording', () => {
  it('has every default token known and no long dashes', () => {
    expect(wordingProblems(DEFAULT_WORDING)).toEqual([]);
    expect(DEFAULT_WORDING.terms).toHaveLength(7);
  });
  it('rejects unknown tokens and long dashes', () => {
    const bad = { ...DEFAULT_WORDING, intro: 'Hello {{nope}}', provisional: `A ${String.fromCharCode(0x2014)} B` };
    const p = wordingProblems(bad);
    expect(p.join(' ')).toMatch(/unknown fields: nope/);
    expect(p.join(' ')).toMatch(/long dash/);
  });
  it('fills tokens, singular probation and bold rules', () => {
    const v = offerValues({ company: { name: 'Sample Company', email: null, phone: null, address: null, website: null }, candidate: { name: 'Asha Sample', email: 'candidate@example.com', address: 'Sample City' }, fields: { ...fields, probation_months: 1 } }, { placeholders: true });
    expect(v.probation_period).toBe('1 month');
    expect(v.comp_label).toBe('stipend');
    expect(v.company_email).toBe('[company email]');
    expect(OFFER_TOKENS.every((t) => t in v)).toBe(true);
    const segs = toSegments('Dear {{candidate_name}}, {{position}} on {{joining_date}} for {{comp_amount}}', v, { boldName: true });
    expect(segs.find((s) => s.text === 'Asha Sample')?.bold).toBe(true);
    expect(segs.find((s) => s.text === 'Sample Role')?.bold).toBe(true);
    expect(segs.find((s) => s.text === 'th')?.sup).toBe(true);
    expect(segs.find((s) => s.text.includes('1,20,000'))?.bold).toBeFalsy();
    const nameOnly = toSegments('{{candidate_name}}', v);
    expect(nameOnly[0]!.bold).toBeFalsy();
  });
  it('reads the old offer shape', () => {
    expect(offerFields.safeParse({ job_title: 'x', ctc: '1' }).success).toBe(false);
    expect(normaliseOfferFields({ job_title: 'Designer', ctc: '5,00,000', joining_date: '2027-01-10', expiry_date: '2026-12-20' })).toMatchObject({ legacy: true, position: 'Designer', comp_amount: 500000, comp_label: 'Salary' });
  });
});

describe('images', () => {
  it('reads real bytes, and checks size and type', async () => {
    const png = await samplePng(150, 120);
    expect(imageInfo(png)).toEqual({ type: 'png', width: 150, height: 120 });
    expect(checkImage(png).ok).toBe(true);
    expect(checkImage(await samplePng(50, 200))).toMatchObject({ ok: false });
    expect(checkImage(Buffer.from('not an image at all, just text'))).toMatchObject({ ok: false });
    expect(checkImage(Buffer.concat([png, Buffer.alloc(1024 * 1024)]))).toMatchObject({ ok: false, message: expect.stringMatching(/1 MB/) });
    expect(imageInfo(Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x78, 0x00, 0x64, 0x03, 0, 0, 0]))).toEqual({ type: 'jpeg', width: 100, height: 120 });
  });
});

describe('interview rounds', () => {
  it('has no Assignment kind and the default list has two rounds', () => {
    expect(DEFAULT_STAGES.map((s) => s.name)).toEqual(['Applied', 'Screen', 'Interview round 1', 'Interview round 2', 'Offer', 'Hired', 'Rejected']);
    expect(DEFAULT_STAGES.filter((s) => s.kind === 'interview')).toHaveLength(2);
    const dirs = ['components', 'lib', 'app', 'supabase/seed-data'];
    const hits: string[] = [];
    const walk = (p: string) => {
      for (const n of readdirSync(join(root, p))) {
        const f = join(p, n);
        if (statSync(join(root, f)).isDirectory()) walk(f);
        else if (/\.(ts|tsx|json)$/.test(n) && /(['"`])assignment\1|\bAssignment\b/.test(readFileSync(join(root, f), 'utf8')) && /hiring|pilot/i.test(f)) hits.push(f);
      }
    };
    dirs.forEach(walk);
    expect(hits).toEqual([]);
  });
  it('shows two interview rounds as separate funnel steps', () => {
    const stages = [
      { id: 's1', opening_id: 'o', name: 'Applied', kind: 'applied', sort_order: 1 },
      { id: 's2', opening_id: 'o', name: 'Interview round 1', kind: 'interview', sort_order: 2 },
      { id: 's3', opening_id: 'o', name: 'Interview round 2', kind: 'interview', sort_order: 3 },
      { id: 's4', opening_id: 'o', name: 'Offer', kind: 'offer', sort_order: 4 },
      { id: 's5', opening_id: 'o', name: 'Hired', kind: 'hired', sort_order: 5 },
      { id: 's6', opening_id: 'o', name: 'Rejected', kind: 'rejected', sort_order: 6 },
    ];
    const app = (id: string, stage: string) => ({ id, opening_id: 'o', stage_id: stage, status: 'Active', source: 'Referral', applied_at: '2026-12-01T00:00:00Z', hired_at: null, reject_reason: null });
    const f = funnel([app('a', 's3'), app('b', 's2'), app('c', 's1')], stages, []);
    expect(f.map((x) => x.stage)).toEqual(['Applied', 'Interview round 1', 'Interview round 2', 'Offer', 'Hired']);
    expect(f.map((x) => x.count)).toEqual([3, 2, 1, 0, 0]);
  });
  it('the stage editor names the next free round', async () => {
    const src = read('components/hiring/StagesEditor.tsx');
    expect(src).toContain('Add interview round');
    expect(src).not.toMatch(/assignment/i);
    const { nextRoundName } = await import('@/components/hiring/StagesEditor');
    expect(nextRoundName([{ name: 'Interview round 1' }, { name: 'Interview round 2' }, { name: 'Offer' }])).toBe('Interview round 3');
    expect(nextRoundName([{ name: 'Interview round 2' }])).toBe('Interview round 1');
  });
});

describe('repository hygiene', () => {
  it('adds no image files to app, lib, components, public or supabase', () => {
    const found: string[] = [];
    const walk = (p: string) => {
      for (const n of readdirSync(join(root, p))) {
        const f = join(p, n);
        if (statSync(join(root, f)).isDirectory()) walk(f);
        else if (/\.(png|jpe?g|gif|webp)$/i.test(n)) found.push(f);
      }
    };
    ['app', 'lib', 'components', 'public', 'supabase'].forEach(walk);
    expect(found).toEqual([]);
  });
  it('keeps the SMTP password out of every response shape', () => {
    const src = read('lib/actions/hiring/email.ts');
    expect(src).not.toMatch(/smtp_pass_enc\s*:/);
    expect(read('supabase/policies.sql')).not.toMatch(/grant select \([^)]*smtp_pass_enc/);
    expect(read('supabase/migrations/008_hiring_round11.sql')).not.toMatch(/grant select \([^)]*smtp_pass_enc/);
  });
});
