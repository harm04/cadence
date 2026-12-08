import { expect, test } from './fixtures';
import { one, q, sql, uid } from './db';
import { completeOfferSettings } from './hiringHelpers';

/**
 * Round 10: Hiring. Resend is a fake (e2e/mock-resend.mjs, port 4010); the app under test must be started with
 * RESEND_API_URL=http://127.0.0.1:4010 (playwright.config.ts does this). No real email is ever sent.
 */
test.describe.configure({ mode: 'serial' });

const MOCK = 'http://127.0.0.1:4010';
interface Mail {
  id: string;
  from: string;
  to: string[];
  subject: string;
  text: string;
  attachments: string[];
  attachmentDetails: { filename: string; contentType: string | null; bytes: number; startsWith: string }[];
}
const log = async () => (await (await fetch(`${MOCK}/__log`)).json()) as { emails: Mail[]; verified: boolean };

const tag = uid();
// A different slot each run, so earlier runs never collide with this one.
const slot = `2032-${String(1 + Math.floor(Math.random() * 12)).padStart(2, '0')}-${String(1 + Math.floor(Math.random() * 28)).padStart(2, '0')}T10:00`;
const phone = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
const title = `Role ${tag}`;
const names = { a: `Cand A ${tag}`, b: `Cand B ${tag}`, dup: `Dup Person ${tag}` };
let openingId = '';
const cand = (name: string) => one(`select id from candidates where full_name = ${q(name)}`);
const adminEmail = () => one(`select work_email from users_profile where role = 'admin' limit 1`);

test.beforeAll(async () => {
  await fetch(`${MOCK}/__reset`);
  sql(`delete from hiring_sender`);
});

test('a member with no hiring role does not see Hiring at all', async ({ as }) => {
  const page = await as('member');
  await page.goto('/tracker');
  await expect(page.locator('aside a[href="/hiring"]')).toHaveCount(0);
  await page.goto('/hiring');
  await expect(page).toHaveURL(/\/forbidden/);
});

test('an Admin creates an opening, and with no sender the page says emails are off', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/hiring/openings/new');
  await page.getByLabel('Title').fill(title);
  await page.getByRole('button', { name: 'Create opening' }).click();
  await expect(page).toHaveURL(/\/hiring\/openings\/[0-9a-f-]{36}$/);
  openingId = page.url().split('/').pop()!;
  await expect(page.getByTestId('sender-banner')).toContainText('Hiring emails are off until a hiring sender is verified');
  expect(one(`select count(*) from opening_stages where opening_id = ${q(openingId)}`)).toBe('7');
});

test('import a CSV with one duplicate: review it, import, and the duplicate is merged', async ({ as }) => {
  sql(`insert into candidates (full_name, email) values (${q('Existing Person')}, ${q(`dup-${tag}@example.test`)})`);
  const page = await as('admin');
  await page.goto(`/hiring/import?opening=${openingId}`);
  const csv = ['Name,Email,Phone,Company,Source', `${names.a},cand-a-${tag}@example.test,${phone()},Company A,Careers page`, `${names.b},cand-b-${tag}@example.test,${phone()},Company B,Referral`, `${names.dup},dup-${tag}@example.test,${phone()},Company C,Referral`].join('\n');
  await page.getByTestId('import-file').setInputFiles({ name: 'candidates.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByRole('button', { name: 'Read the file' }).click();
  await expect(page.getByText('3 rows found.')).toBeVisible();
  await page.getByRole('button', { name: 'Check for duplicates' }).click();
  await expect(page.getByTestId('duplicate-review')).toContainText('1 possible duplicate');
  await expect(page.getByLabel(/Decision for row/)).toHaveValue('merge');
  await page.getByLabel(/Where does the candidates/).fill('Applied on the careers page');
  await page.getByLabel(/I confirm we may store/).check();
  await page.getByRole('button', { name: /^Import 3 candidates/ }).click();
  await expect(page.getByTestId('import-done')).toContainText('Created 2, merged 1');
  expect(one(`select count(*) from applications where opening_id = ${q(openingId)}`)).toBe('3');
  expect(one(`select count(*) from candidates where email = ${q(`dup-${tag}@example.test`)}`)).toBe('1');
});

test('with no verified sender the bulk email composer cannot send', async ({ as }) => {
  const page = await as('admin');
  await page.goto(`/hiring/openings/${openingId}`);
  await page.getByLabel(`Select ${names.a}`).check();
  await page.getByRole('toolbar', { name: 'Bulk actions' }).getByRole('button', { name: 'Email' }).click();
  await expect(page.getByRole('button', { name: 'Review recipients' })).toBeDisabled();
});

test('settings: set the sender, see DNS records, verify, send a test to myself only', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/hiring/settings');
  await page.getByLabel('Resend', { exact: true }).check();
  await page.getByLabel('From address').fill(`hiring@mail-${tag}.example.test`);
  await page.getByLabel('From name').fill('Hiring Team');
  await page.getByLabel(/Dedicated Resend key/).fill('re_test_key_abcdef123456');
  await page.getByRole('button', { name: 'Save sender' }).click();
  await expect(page.getByTestId('dns-records')).toBeVisible();
  await expect(page.getByTestId('sender-settings')).toContainText('Pending DNS');
  await expect(page.getByTestId('sender-settings').getByRole('button', { name: 'Send test to me' })).toBeDisabled();
  // The stored key is never shown back; only its last four characters are.
  await expect(page.getByTestId('sender-settings')).not.toContainText('re_test_key_abcdef123456');
  expect(one(`select count(*) from hiring_sender where api_key_enc is not null`)).toBe('1');
  await fetch(`${MOCK}/__verify`);
  await page.getByRole('button', { name: 'Check DNS now' }).click();
  await expect(page.getByTestId('sender-settings')).toContainText('Verified');
  const before = (await log()).emails.length;
  await page.getByTestId('sender-settings').getByRole('button', { name: 'Send test to me' }).click();
  await expect.poll(async () => (await log()).emails.length).toBe(before + 1);
  const mail = (await log()).emails.at(-1)!;
  expect(mail.to).toEqual([await adminEmail()]);
  expect(mail.from).toContain(`hiring@mail-${tag}.example.test`);
  await page.goto('/hiring');
  await expect(page.getByTestId('sender-banner')).toHaveCount(0);
});

test('move a candidate to Interview round 1', async ({ as }) => {
  const page = await as('admin');
  await page.goto(`/hiring/openings/${openingId}`);
  await page.getByLabel(`Move ${names.a} to`).selectOption({ label: 'Interview round 1' });
  await expect.poll(() => one(`select s.name from applications a join opening_stages s on s.id = a.stage_id where a.candidate_id = ${q(cand(names.a))} and a.opening_id = ${q(openingId)}`)).toBe('Interview round 1');
  expect(one(`select count(*) from application_events where kind = 'stage_change' and application_id = (select id from applications where candidate_id = ${q(cand(names.a))})`)).not.toBe('0');
});

test('schedule an interview: invite preview, calendar file to the candidate and the panel', async ({ as }) => {
  const page = await as('admin');
  await page.goto(`/hiring/candidates/${cand(names.a)}?tab=interviews`);
  await page.getByRole('button', { name: 'Schedule interview' }).click();
  await page.locator('input[type=datetime-local]').fill(slot);
  await page.getByLabel(/Meeting link/).fill('https://meet.example.test/room');
  await page.getByLabel('Team Member 1').check();
  await expect(page.getByTestId('invite-preview')).toContainText('Interview for');
  const before = (await log()).emails.length;
  await page.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(page.getByTestId('interview-row')).toHaveCount(1);
  await expect.poll(async () => (await log()).emails.length).toBe(before + 2);
  const sent = (await log()).emails.slice(before);
  expect(sent.every((m) => m.attachments.includes('invite.ics'))).toBe(true);
  expect(sent.map((m) => m.to[0])).toContain(`cand-a-${tag}@example.test`);
  expect(one(`select sequence from interviews where application_id = (select id from applications where candidate_id = ${q(cand(names.a))})`)).toBe('0');

  // The same panel member at the same time for another candidate is a conflict, and nothing is created until I confirm.
  await page.goto(`/hiring/candidates/${cand(names.b)}?tab=interviews`);
  await page.getByRole('button', { name: 'Schedule interview' }).click();
  await page.locator('input[type=datetime-local]').fill(slot);
  await page.getByLabel(/Meeting link/).fill('https://meet.example.test/other');
  await page.getByLabel('Team Member 1').check();
  await page.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(page.getByTestId('conflicts')).toContainText('already has an interview at that time');
  expect(one(`select count(*) from interviews where application_id = (select id from applications where candidate_id = ${q(cand(names.b))})`)).toBe('0');
});

test('an interviewer sees Hiring, fills the scorecard and submitting locks it', async ({ as }) => {
  const page = await as('lead');
  await page.goto('/tracker');
  await expect(page.locator('aside a[href="/hiring"]')).toHaveCount(1);
  await page.goto(`/hiring/candidates/${cand(names.a)}?tab=scorecards`);
  await page.getByRole('button', { name: 'Fill in' }).click();
  await expect(page.getByRole('radio', { name: '3 Yes', exact: true })).toHaveCount(4);
  for (const r of await page.getByRole('radio', { name: '3 Yes', exact: true }).all()) await r.check();
  await page.getByRole('radio', { name: 'Yes', exact: true }).check();
  await page.getByLabel('Strengths').fill('Clear thinking');
  await page.getByRole('button', { name: 'Submit scorecard' }).click();
  await expect.poll(() => one(`select count(*) from scorecards where submitted_at is not null and interview_id in (select i.id from interviews i join applications a on a.id = i.application_id where a.candidate_id = ${q(cand(names.a))})`)).toBe('1');
  await expect(page.getByText('Submitted').first()).toBeVisible();
  // No salary for an interviewer.
  await page.goto(`/hiring/candidates/${cand(names.a)}`);
  await expect(page.getByText('Expected CTC')).toHaveCount(0);
});

test('bulk reject: preview and confirm, emails held for 24 hours, Undo restores them', async ({ as }) => {
  const page = await as('admin');
  await page.goto(`/hiring/openings/${openingId}`);
  const before = (await log()).emails.length;
  await page.getByLabel(`Select ${names.b}`).check();
  await page.getByLabel("Select Existing Person").check();
  await page.getByRole('toolbar', { name: 'Bulk actions' }).getByRole('button', { name: 'Reject' }).click();
  await page.getByRole('button', { name: 'Review recipients' }).click();
  await expect(page.getByTestId('recipient-confirm')).toBeVisible();
  await expect(page.getByTestId('recipient-count')).toHaveText('2');
  await expect(page.getByTestId('recipient-confirm')).toContainText('sent after 24 hours');
  await page.getByRole('button', { name: /Reject and queue 2 emails/ }).click();
  await expect(page.locator('.toasts .toast').last()).toContainText('Rejected 2');
  expect(one(`select count(*) from applications where opening_id = ${q(openingId)} and status = 'Rejected'`)).toBe('2');
  expect(one(`select count(*) from email_sends where status = 'Queued' and send_after > now() + interval '23 hours' and application_id in (select id from applications where opening_id = ${q(openingId)})`)).toBe('2');
  expect((await log()).emails.length).toBe(before);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => one(`select count(*) from applications where opening_id = ${q(openingId)} and status = 'Rejected'`)).toBe('0');
  expect(one(`select count(*) from email_sends where status = 'Cancelled' and application_id in (select id from applications where opening_id = ${q(openingId)})`)).toBe('2');
  expect((await log()).emails.length).toBe(before);
});

test('offer: draft, submit, Admin approves, send, candidate accepts once through the link', async ({ as, browser }) => {
  const page = await as('admin');
  await completeOfferSettings(page);
  await page.goto(`/hiring/candidates/${cand(names.a)}?tab=offer`);
  await page.getByLabel('Amount in rupees').fill('120000');
  await page.getByLabel('Joining date').fill('2031-02-01');
  await page.getByLabel('Working days and hours').fill('Monday to Friday, 10:00 am to 6:00 pm');
  await page.getByLabel('Candidate address').fill('Sample City, Sample State');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('button', { name: 'Submit for approval' })).toBeVisible();
  await page.getByRole('button', { name: 'Preview PDF' }).click();
  await expect(page.getByTestId('offer-pdf-frame')).toBeVisible();
  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await page.getByRole('button', { name: 'Approve offer' }).click();
  const send = page.getByRole('button', { name: 'Send offer' });
  await expect(send).toBeVisible();
  const before = (await log()).emails.length;
  await send.click();
  await expect.poll(async () => (await log()).emails.length).toBe(before + 1);
  const mail = (await log()).emails.at(-1)!;
  expect(mail.attachments).toHaveLength(1);
  expect(mail.attachments[0]).toMatch(/^Offer-Letter-.*\.pdf$/);
  expect(mail.attachmentDetails[0]).toMatchObject({ contentType: 'application/pdf', startsWith: '%PDF-' });
  const token = /\/offer\/([A-Za-z0-9_-]+)/.exec(mail.text)?.[1];
  expect(token).toBeTruthy();
  // Only a hash is stored.
  expect(one(`select count(*) from offer_letters where response_token_hash = ${q(token!)}`)).toBe('0');

  const ctx = await browser.newContext();
  const pub = await ctx.newPage();
  const base = new URL(page.url()).origin;
  await pub.goto(`${base}/offer/${token}`);
  await expect(pub.getByRole('heading', { name: /Your offer from/ })).toBeVisible();
  await pub.getByRole('button', { name: 'Accept offer' }).click();
  await expect(pub.getByTestId('offer-done')).toContainText('You accepted the offer');
  await pub.goto(`${base}/offer/${token}`);
  await expect(pub.getByText('already been answered')).toBeVisible();
  await pub.goto(`${base}/offer/not-a-real-token-123456789`);
  await expect(pub.getByText('This link is not valid')).toBeVisible();
  await ctx.close();
  expect(one(`select status from offer_letters where application_id = (select id from applications where candidate_id = ${q(cand(names.a))})`)).toBe('Accepted');
});

test('hire and hand over to onboarding: marks Hired, prefills, never creates a sign-in', async ({ as }) => {
  const page = await as('admin');
  const users = one(`select count(*) from users_profile`);
  const auth = one(`select count(*) from auth.users`);
  await page.goto(`/hiring/candidates/${cand(names.a)}?tab=offer`);
  await page.getByRole('button', { name: 'Hire and prepare onboarding' }).click();
  await expect(page.getByTestId('handoff')).toContainText(names.a);
  await expect(page.getByRole('link', { name: 'Open Manage to add the member' })).toBeVisible();
  expect(one(`select status from applications where candidate_id = ${q(cand(names.a))} and opening_id = ${q(openingId)}`)).toBe('Hired');
  expect(one(`select count(*) from users_profile`)).toBe(users);
  expect(one(`select count(*) from auth.users`)).toBe(auth);
});

test.afterAll(() => {
  sql(`delete from hiring_sender`);
});
