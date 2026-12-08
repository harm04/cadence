import { expect, test } from './fixtures';
import { one, q, sql, uid } from './db';
import { completeOfferSettings, makePng } from './hiringHelpers';

/**
 * Round 11: Hiring follow-ups. Google SMTP is a fake (e2e/mock-smtp.mjs, ports 4025 and 4026) and Resend is a fake
 * (e2e/mock-resend.mjs, port 4010). Only fake data is used. Nothing real is ever emailed.
 */
test.describe.configure({ mode: 'serial' });

const SMTP = 'http://127.0.0.1:4026';
const RESEND = 'http://127.0.0.1:4010';
const PASSWORD = 'test-app-password-0000';
interface SmtpMail {
  from: string | null;
  fromAddress: string | null;
  to: string[];
  subject: string | null;
  text: string | null;
  html: string | null;
  attachments: { filename: string | null; contentType: string; contentTypeFull: string | null; bytes: number; startsWith: string }[];
}
const smtpLog = async () => ((await (await fetch(`${SMTP}/__log`)).json()) as { messages: SmtpMail[]; logins: number });
const resendLog = async () => ((await (await fetch(`${RESEND}/__log`)).json()) as { emails: { to: string[]; text: string; html: string | null; attachments: string[]; attachmentDetails: { filename: string; contentType: string | null; startsWith: string }[] }[] });

const tag = uid();
const slot = (n: number) => `2033-${String(1 + Math.floor(Math.random() * 12)).padStart(2, '0')}-${String(1 + Math.floor(Math.random() * 28)).padStart(2, '0')}T${String(9 + n).padStart(2, '0')}:00`;
const title = `Round11 ${tag}`;
const person = `Asha Sample ${tag}`;
const fromAddr = `sender-${tag}@example.com`;
let openingId = '';
let candId = '';
let appId = '';
const adminEmail = () => one(`select work_email from users_profile where role = 'admin' limit 1`);
const settingsCard = (page: import('@playwright/test').Page) => page.getByTestId('sender-settings');

test.beforeAll(async () => {
  await fetch(`${SMTP}/__reset`);
  await fetch(`${RESEND}/__reset`);
  sql(`delete from hiring_sender`);
});

test('SMTP is the default sender type; a wrong app password fails and is never shown back', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/hiring/settings');
  await page.waitForTimeout(800);
  await expect(page.getByLabel('Google Workspace or Gmail (SMTP)')).toBeChecked();
  await expect(page.getByTestId('smtp-help')).toContainText('App passwords');
  await page.getByLabel('From address').fill(fromAddr);
  await page.getByLabel('From name').fill('Sample Team');
  await page.getByLabel('App password').fill('wrong-password-123');
  await page.getByRole('button', { name: 'Save sender' }).click();
  await expect(settingsCard(page)).toContainText('Not verified');
  await expect(page.getByTestId('dns-records')).toHaveCount(0);
  await page.getByRole('button', { name: 'Verify and send test' }).click();
  await expect(settingsCard(page)).toContainText('Failed');
  expect((await smtpLog()).messages).toHaveLength(0);
  const html = await page.content();
  expect(html).not.toContain('wrong-password-123');
  expect(one(`select count(*) from activity_log where before::text like '%wrong-password-123%' or after::text like '%wrong-password-123%'`)).toBe('0');
});

test('sending is refused until verified; then Verify sends exactly one test, to the signed-in Admin only', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/hiring/settings');
  await page.waitForTimeout(800);
  await page.getByLabel('App password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Save sender' }).click();
  await expect(settingsCard(page)).toContainText('Ends 0000'.toLowerCase().replace('ends', 'ends'));
  await expect(settingsCard(page)).toContainText('Not verified');
  expect(one(`select domain_status from hiring_sender`)).not.toBe('verified');
  await page.getByRole('button', { name: 'Verify and send test' }).click();
  await expect(settingsCard(page)).toContainText('Verified');
  await expect(page.getByTestId('dns-records')).toHaveCount(0);
  await expect.poll(async () => (await smtpLog()).messages.length).toBe(1);
  const m = (await smtpLog()).messages[0]!;
  expect(m.to).toEqual([await adminEmail()]);
  expect(m.fromAddress).toBe(fromAddr);
  expect(m.html).toContain('<table');
  // The password is not in the page, the audit rows, or the database columns the browser can read.
  expect(await page.content()).not.toContain(PASSWORD);
  expect(one(`select count(*) from activity_log where before::text like ${q(`%${PASSWORD}%`)} or after::text like ${q(`%${PASSWORD}%`)}`)).toBe('0');
  expect(one(`select count(*) from hiring_sender where smtp_pass_enc is not null`)).toBe('1');
  expect(one(`select smtp_pass_last4 from hiring_sender`)).toBe('0000');
});

test('changing the address or the password makes the sender unverified again', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/hiring/settings');
  await page.waitForTimeout(800);
  await page.getByLabel('From address').fill(`other-${tag}@example.com`);
  await page.getByRole('button', { name: 'Save sender' }).click();
  await expect(settingsCard(page)).toContainText('Not verified');
  await page.getByRole('button', { name: 'Verify and send test' }).click();
  await expect(settingsCard(page)).toContainText('Verified');
  await page.getByLabel('App password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Save sender' }).click();
  await expect(settingsCard(page)).toContainText('Not verified');
  await page.getByLabel('From address').fill(fromAddr);
  await page.getByRole('button', { name: 'Save sender' }).click();
  await page.getByRole('button', { name: 'Verify and send test' }).click();
  await expect(settingsCard(page)).toContainText('Verified');
});

test('an opening with candidates; the default stages have two interview rounds and no Assignment', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/hiring/openings/new');
  await page.getByLabel('Title').fill(title);
  await page.getByRole('button', { name: 'Create opening' }).click();
  await expect(page).toHaveURL(/\/hiring\/openings\/[0-9a-f-]{36}$/);
  openingId = page.url().split('/').pop()!;
  expect(sql(`select name from opening_stages where opening_id = ${q(openingId)} order by sort_order`)).toEqual(['Applied', 'Screen', 'Interview round 1', 'Interview round 2', 'Offer', 'Hired', 'Rejected']);
  expect(one(`select count(*) from opening_stages where opening_id = ${q(openingId)} and kind = 'assignment'`)).toBe('0');
  sql(`insert into candidates (full_name, email) values (${q(person)}, ${q(`candidate-${tag}@example.com`)})`);
  candId = one(`select id from candidates where full_name = ${q(person)}`);
  sql(`insert into applications (candidate_id, opening_id, stage_id) select ${q(candId)}, ${q(openingId)}, id from opening_stages where opening_id = ${q(openingId)} and name = 'Applied'`);
  appId = one(`select id from applications where candidate_id = ${q(candId)} and opening_id = ${q(openingId)}`);
});

test('stages editor: Add interview round, rename, reorder and save persist', async ({ as }) => {
  const page = await as('admin');
  await page.goto(`/hiring/openings/${openingId}/edit`);
  await page.waitForTimeout(800);
  await expect(page.getByLabel('Stage 3 name')).toHaveValue('Interview round 1');
  await page.getByRole('button', { name: 'Add interview round' }).click();
  await expect(page.getByLabel('Stage 5 name')).toHaveValue('Interview round 3');
  await expect(page.getByLabel('Stage 6 name')).toHaveValue('Offer');
  await page.getByLabel('Stage 5 name').fill('Founder chat');
  await page.getByRole('button', { name: 'Move Founder chat up' }).click();
  await page.getByRole('button', { name: 'Save stages' }).click();
  await expect.poll(() => sql(`select name from opening_stages where opening_id = ${q(openingId)} order by sort_order`).join('|')).toContain('Interview round 1|Interview round 2|Founder chat'.replace('Interview round 2|Founder chat', 'Founder chat|Interview round 2'));
  // Give round 2 its own scorecard, with two criteria, so the rounds differ.
  sql(`insert into scorecard_templates (name, criteria) values (${q(`Round two ${tag}`)}, '[{"key":"depth","label":"Depth of knowledge","weight":2,"description":"Sample."},{"key":"fit","label":"Team fit","weight":1,"description":"Sample."}]'::jsonb) on conflict do nothing`);
  sql(`update opening_stages set scorecard_template_id = (select id from scorecard_templates where name = ${q(`Round two ${tag}`)}) where opening_id = ${q(openingId)} and name = 'Interview round 2'`);
  // Put it back to a tidy state for the next tests.
  sql(`update opening_stages set name = 'Interview round 3', sort_order = sort_order where opening_id = ${q(openingId)} and name = 'Founder chat'`);
});

test('scheduling needs a round; the round shows in the list, the invite and the scorecard', async ({ as }) => {
  const page = await as('admin');
  await page.goto(`/hiring/candidates/${candId}?tab=interviews`);
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Schedule interview' }).click();
  await expect(page.getByTestId('round-select')).toBeVisible();
  await expect(page.getByTestId('round-select').locator('option')).toHaveCount(3);
  await page.getByTestId('round-select').selectOption({ label: 'Interview round 1' });
  await page.locator('input[type=datetime-local]').fill(slot(1));
  await page.getByLabel(/Meeting link/).fill('https://meet.example.test/room');
  await page.getByLabel('Team Member 1').check();
  await expect(page.getByTestId('invite-preview')).toBeVisible();
  const frame = page.getByTestId('invite-preview').locator('iframe');
  await expect(frame).toBeVisible();
  const before = (await smtpLog()).messages.length;
  await page.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(page.getByTestId('interview-row')).toHaveCount(1);
  await expect(page.getByTestId('interview-round')).toHaveText('Interview round 1');
  await expect.poll(async () => (await smtpLog()).messages.length).toBe(before + 2);
  const sent = (await smtpLog()).messages.slice(before);
  for (const m of sent) {
    const ics = m.attachments.find((a) => a.filename === 'invite.ics');
    expect(ics, 'invite.ics attached').toBeTruthy();
    expect(ics!.contentTypeFull).toMatch(/text\/calendar/);
    expect(ics!.contentTypeFull).toMatch(/method=REQUEST/i);
    expect(m.html).toContain('Interview round 1');
    expect(m.text).toContain('Interview round 1');
  }
  expect(sent.map((m) => m.to[0])).toContain(`candidate-${tag}@example.com`);
  expect(one(`select stage_id is not null from interviews where application_id = ${q(appId)}`)).toBe('t');
});

test('a second interview in round 2 has its own scorecard criteria', async ({ as }) => {
  const page = await as('admin');
  await page.goto(`/hiring/candidates/${candId}?tab=interviews`);
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Schedule interview' }).click();
  await page.getByTestId('round-select').selectOption({ label: 'Interview round 2' });
  await page.locator('input[type=datetime-local]').fill(slot(3));
  await page.getByLabel(/Meeting link/).fill('https://meet.example.test/second');
  await page.getByLabel('Team Member 1').check();
  await page.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(page.getByTestId('interview-row')).toHaveCount(2);
  await expect.poll(async () => (await page.getByTestId('interview-round').allTextContents()).sort()).toEqual(['Interview round 1', 'Interview round 2']);
  const lead = await as('lead');
  await lead.goto(`/hiring/candidates/${candId}?tab=scorecards`);
  await lead.waitForTimeout(800);
  const fills = lead.getByRole('button', { name: 'Fill in' });
  await expect(fills).toHaveCount(2);
  await fills.nth(0).click();
  await expect(lead.getByRole('radio', { name: '3 Yes', exact: true }).first()).toBeVisible();
  const first = await lead.getByRole('radio', { name: '3 Yes', exact: true }).count();
  await lead.reload();
  await lead.waitForTimeout(800);
  await lead.getByRole('button', { name: 'Fill in' }).nth(1).click();
  await expect(lead.getByRole('radio', { name: '3 Yes', exact: true }).first()).toBeVisible();
  const second = await lead.getByRole('radio', { name: '3 Yes', exact: true }).count();
  expect(new Set([first, second]).size, 'the two rounds use different criteria').toBe(2);
  expect([first, second].sort()).toEqual([2, 4]);
});

test('template editor: five groups, no Kind dropdown, no test email, chips insert, dirty save and reset', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/hiring/settings');
  await page.waitForTimeout(800);
  const ed = page.getByTestId('template-editor');
  for (const g of ['interview_invite', 'reschedule', 'rejection', 'offer', 'custom']) await expect(ed.getByTestId(`group-${g}`)).toBeVisible();
  await expect(ed.getByText('Test email', { exact: true })).toHaveCount(0);
  await expect(ed.getByLabel('Kind')).toHaveCount(0);
  await expect(ed.getByTestId('template-item')).toHaveCount(5);
  await ed.getByTestId('template-item').filter({ hasText: /^Interview invite/ }).first().click();
  await expect(ed.getByTestId('template-used-for')).not.toBeEmpty();
  const save = ed.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeDisabled();
  const body = ed.getByLabel('Body');
  await body.click();
  await ed.getByTestId('chips').getByRole('button').first().click();
  await expect(save).toBeEnabled();
  const frame = ed.locator('iframe').first();
  await expect(frame).toBeVisible();
  // Mobile toggle narrows the preview.
  await ed.getByRole('button', { name: 'Mobile' }).click();
  const w = await frame.evaluate((el) => (el as HTMLIFrameElement).getBoundingClientRect().width);
  expect(w).toBeLessThan(420);
  await ed.getByRole('button', { name: 'Desktop' }).click();
  await ed.getByLabel('Heading (optional)').fill('A custom heading');
  await save.click();
  await expect(save).toBeDisabled();
  await expect.poll(() => one(`select heading from email_templates where system_key = 'interview_invite'`)).toBe('A custom heading');
  await ed.getByRole('button', { name: 'Reset to default' }).click();
  await page.getByRole('button', { name: /^Reset/ }).last().click();
  await expect.poll(() => one(`select coalesce(heading, '') from email_templates where system_key = 'interview_invite'`)).not.toBe('A custom heading');
  // A built-in cannot be deleted; a custom one can.
  await expect(ed.getByRole('button', { name: 'Delete' })).toHaveCount(0);
  await ed.getByTestId('new-template').click();
  await ed.getByLabel('Name').fill(`Note ${tag}`);
  await ed.getByLabel('Subject').fill('Hello {{candidate_name}}');
  await ed.getByLabel('Body').fill('Hi {{candidate_name}}');
  await ed.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(ed.getByRole('button', { name: 'Delete' })).toBeVisible();
  expect(one(`select count(*) from email_templates where name = ${q(`Note ${tag}`)} and system_key is null`)).toBe('1');
  await ed.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: /^Delete/ }).last().click();
  await expect.poll(() => one(`select count(*) from email_templates where name = ${q(`Note ${tag}`)}`)).toBe('0');
  // Unsaved edits are guarded when you switch templates.
  await ed.getByTestId('template-item').first().click();
  await ed.getByLabel('Subject').fill('Changed subject');
  await ed.getByTestId('template-item').nth(1).click();
  await expect(page.getByText('Discard your changes?')).toBeVisible();
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await expect(ed.getByLabel('Subject')).toHaveValue('Changed subject');
});

test('a button needs both a label and a link', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/hiring/settings');
  await page.waitForTimeout(800);
  const ed = page.getByTestId('template-editor');
  await ed.getByTestId('template-item').filter({ hasText: /^Offer/ }).first().click();
  await ed.getByLabel('Button label').fill('');
  await expect(ed.getByText('A button needs both a label and a link')).toBeVisible();
  await expect(ed.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
});

test('offer letter settings: images upload, replace and are checked; wording edits, resets and rejects unknown tokens', async ({ as }) => {
  const page = await as('admin');
  await completeOfferSettings(page);
  const card = page.getByTestId('offer-letter-settings');
  expect(one(`select logo_path from offer_letter_settings`)).toBe('branding/logo.png');
  // Replace with a new image.
  await card.getByTestId('file-logo').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: makePng(260, 130, [10, 10, 10]) });
  await expect(page.locator('.toasts .toast').last()).toContainText('Logo saved');
  // Not an image, too small and over 1 MB are refused.
  await page.waitForTimeout(1500);
  await card.getByTestId('file-signature').setInputFiles({ name: 'signature.png', mimeType: 'image/png', buffer: Buffer.from('not an image at all') });
  await expect(page.locator('.toasts')).toContainText(/not a PNG|image|JPEG/i);
  await page.waitForTimeout(1500);
  await card.getByTestId('file-signature').setInputFiles({ name: 'signature.png', mimeType: 'image/png', buffer: makePng(40, 40) });
  await expect(page.locator('.toasts')).toContainText('too small');
  await page.waitForTimeout(1500);
  await card.getByTestId('file-signature').setInputFiles({ name: 'signature.png', mimeType: 'image/png', buffer: Buffer.concat([makePng(200, 120), Buffer.alloc(1_100_000)]) });
  await expect(page.locator('.toasts')).toContainText(/1 MB|large/i);
  // The images are private: the public logo route only serves the logo.
  const base = new URL(page.url()).origin;
  const logo = await fetch(`${base}/api/hiring/brand/logo`);
  expect(logo.status).toBe(200);
  expect(logo.headers.get('content-type')).toMatch(/image\//);
  // Wording: an unknown token blocks Save, a fix saves, Reset restores.
  const t1 = card.getByRole('textbox', { name: 'Term 1' });
  const original = await t1.inputValue();
  await t1.fill('This term has {{not_a_real_field}} in it');
  await expect(card.getByTestId('wording-problems')).toBeVisible();
  await expect(card.getByRole('button', { name: /Save wording/ })).toBeDisabled();
  await t1.fill('Edited term for the company');
  await card.getByRole('button', { name: /Save wording/ }).click();
  await expect.poll(() => one(`select wording::text from offer_letter_settings`)).toContain('Edited term for the company');
  await card.getByRole('button', { name: 'Reset wording to default' }).click();
  await page.getByRole('button', { name: 'Reset wording', exact: true }).click();
  await expect.poll(() => one(`select wording::text from offer_letter_settings`)).not.toContain('Edited term for the company');
  expect(original.length).toBeGreaterThan(0);
  await expect(card.getByTestId('sample-pdf-frame')).toBeVisible();
});

let token = '';
let firstPdf: SmtpMail['attachments'][number] | undefined;

test('offer with incomplete settings is blocked with a list and nothing is queued', async ({ as }) => {
  sql(`update offer_letter_settings set company_phone = null`);
  const queued = one(`select count(*) from email_sends where application_id = ${q(appId)}`);
  const smtpBefore = (await smtpLog()).messages.length;
  const page = await as('admin');
  await page.goto(`/hiring/candidates/${candId}?tab=offer`);
  await page.waitForTimeout(800);
  await expect(page.getByTestId('offer-missing')).toContainText('Company phone');
  await page.getByLabel('Amount in rupees').fill('120000');
  await expect(page.getByTestId('amount-preview')).toContainText('1,20,000');
  await page.getByLabel('Joining date').fill('2033-02-01');
  await page.getByLabel('Working days and hours').fill('Monday to Friday, 10:00 am to 6:00 pm');
  await page.getByLabel('Candidate address').fill('Sample City, Sample State');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.getByRole('button', { name: 'Preview PDF' }).click();
  await expect(page.getByTestId('offer-pdf-frame')).toBeVisible();
  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await page.getByRole('button', { name: 'Approve offer' }).click();
  await expect(page.getByRole('button', { name: 'Send offer' })).toBeDisabled();
  expect(one(`select count(*) from email_sends where application_id = ${q(appId)}`)).toBe(queued);
  expect((await smtpLog()).messages).toHaveLength(smtpBefore);
});

test('SMTP offer email carries the PDF; the public page shows the details and a token-gated download', async ({ as, browser }) => {
  sql(`update offer_letter_settings set company_phone = '+00 00000 00000'`);
  const page = await as('admin');
  await page.goto(`/hiring/candidates/${candId}?tab=offer`);
  await page.waitForTimeout(800);
  const before = (await smtpLog()).messages.length;
  await page.getByRole('button', { name: 'Send offer' }).click();
  await expect.poll(async () => (await smtpLog()).messages.length).toBe(before + 1);
  const m = (await smtpLog()).messages.at(-1)!;
  expect(m.to).toEqual([`candidate-${tag}@example.com`]);
  expect(m.attachments).toHaveLength(1);
  firstPdf = m.attachments[0]!;
  expect(firstPdf.filename).toMatch(/^Offer-Letter-.*\.pdf$/);
  expect(firstPdf.contentType).toBe('application/pdf');
  expect(firstPdf.startsWith).toBe('%PDF-');
  token = /\/offer\/([A-Za-z0-9_-]+)/.exec(m.text ?? '')?.[1] ?? '';
  expect(token).toBeTruthy();
  expect(m.html).toContain(`/offer/${token}`);
  const ctx = await browser.newContext();
  const pub = await ctx.newPage();
  const base = new URL(page.url()).origin;
  await pub.goto(`${base}/offer/${token}`);
  await expect(pub.getByTestId('offer-details')).toContainText('1,20,000');
  const res = await ctx.request.get(`${base}/offer/${token}/pdf`);
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('application/pdf');
  const bytes = await res.body();
  expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  expect((await ctx.request.get(`${base}/offer/not-a-real-token-123456789/pdf`)).status()).toBe(404);
  await ctx.close();
});

test('the reminder carries the same PDF with a fresh link, and the old link stops working', async ({ as, browser }) => {
  const page = await as('admin');
  await page.goto(`/hiring/candidates/${candId}?tab=offer`);
  await page.waitForTimeout(800);
  const before = (await smtpLog()).messages.length;
  await page.getByRole('button', { name: 'Send reminder' }).click();
  await expect.poll(async () => (await smtpLog()).messages.length).toBe(before + 1);
  const m = (await smtpLog()).messages.at(-1)!;
  expect(m.attachments).toHaveLength(1);
  expect(m.attachments[0]!.filename).toBe(firstPdf!.filename);
  expect(m.attachments[0]!.bytes).toBe(firstPdf!.bytes);
  const fresh = /\/offer\/([A-Za-z0-9_-]+)/.exec(m.text ?? '')?.[1] ?? '';
  expect(fresh).toBeTruthy();
  expect(fresh).not.toBe(token);
  const ctx = await browser.newContext();
  const base = new URL(page.url()).origin;
  expect((await ctx.request.get(`${base}/offer/${token}/pdf`)).status()).toBe(404);
  expect((await ctx.request.get(`${base}/offer/${fresh}/pdf`)).status()).toBe(200);
  const pub = await ctx.newPage();
  await pub.goto(`${base}/offer/${token}`);
  await expect(pub.getByText('This link is not valid')).toBeVisible();
  // Withdrawing the offer closes the download too.
  sql(`update offer_letters set status = 'Withdrawn' where application_id = ${q(appId)}`);
  expect((await ctx.request.get(`${base}/offer/${fresh}/pdf`)).status()).toBe(404);
  await ctx.close();
});

test('a Resend sender also attaches the offer PDF and sends HTML', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/hiring/settings');
  await page.waitForTimeout(800);
  await page.getByLabel('Resend', { exact: true }).check();
  await page.getByLabel('From address').fill(`resend-${tag}@example.com`);
  await page.getByLabel(/Dedicated Resend key/).fill('re_test_key_abcdef123456');
  await page.getByRole('button', { name: 'Save sender' }).click();
  await expect(page.getByTestId('dns-records')).toBeVisible();
  await fetch(`${RESEND}/__verify`);
  await page.getByRole('button', { name: 'Check DNS now' }).click();
  await expect(settingsCard(page)).toContainText('Verified');
  await page.goto(`/hiring/candidates/${candId}?tab=offer`);
  await page.waitForTimeout(800);
  await page.getByLabel('Amount in rupees').fill('150000');
  await page.getByLabel('Joining date').fill('2033-03-01');
  await page.getByLabel('Working days and hours').fill('Monday to Friday, 10:00 am to 6:00 pm');
  await page.getByLabel('Candidate address').fill('Sample City, Sample State');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('button', { name: 'Submit for approval' })).toBeVisible();
  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await page.getByRole('button', { name: 'Approve offer' }).click();
  const before = (await resendLog()).emails.length;
  await page.getByRole('button', { name: 'Send offer' }).click();
  await expect.poll(async () => (await resendLog()).emails.length).toBe(before + 1);
  const mail = (await resendLog()).emails.at(-1)!;
  expect(mail.attachmentDetails[0]).toMatchObject({ contentType: 'application/pdf', startsWith: '%PDF-' });
  expect(mail.attachments[0]).toMatch(/^Offer-Letter-.*\.pdf$/);
  expect(mail.html).toContain('<table');
});

test.afterAll(() => {
  if (appId) {
    sql(`delete from interviews where application_id = ${q(appId)}`);
    sql(`delete from applications where id = ${q(appId)}`);
  }
  if (openingId) sql(`delete from job_openings where id = ${q(openingId)}`);
  if (candId) sql(`delete from candidates where id = ${q(candId)}`);
  sql(`delete from scorecard_templates where name = ${q(`Round two ${tag}`)}`);
  sql(`delete from hiring_sender`);
});
