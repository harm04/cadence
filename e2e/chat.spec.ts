import { expect, test, toast } from './fixtures';
import { one, q, sql, uid } from './db';

/** Team chat: QA items 7, 13, 18, 28 and 32. */

test('7, 18, 28: Create group is a full-page dialog, focuses the name, and says what the name becomes', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/chat');
  await expect(page.locator('#chatIn')).toBeFocused();
  await page.getByRole('button', { name: 'Create group' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create group' });
  await expect(dialog).toBeVisible();
  // Portaled to <body> with a full-window scrim.
  expect(await page.evaluate(() => document.querySelector('.scrim')?.parentElement === document.body)).toBe(true);
  await expect(page.locator('#gName')).toBeFocused();

  await page.locator('#gName').fill('QA bad name!!');
  await expect(page.locator('#gName-hint')).toContainText('Shows as #qa-bad-name. Capitals become lower case');

  const existing = one(`select name from chat_channels where not is_dm order by created_at limit 1`);
  await page.locator('#gName').fill(existing);
  await expect(page.locator('#gName-hint')).toContainText(`There is already a #${existing} channel`);
  await expect(page.locator('#gName')).toHaveAttribute('aria-invalid', 'true');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
});

test('13, 32: edit your own message (marked edited) and delete it after confirming', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/chat');
  await expect(page.locator('#chatIn')).toBeFocused();
  const text = `E2E message ${uid()}`;
  await page.locator('#chatIn').fill(text);
  await page.locator('#chatIn').press('Enter');
  const msg = page.locator('.cmsg.mine').filter({ hasText: text });
  await expect(msg).toBeVisible();

  await msg.hover();
  await msg.getByRole('button', { name: 'Edit message' }).click();
  const box = msg.getByRole('textbox', { name: 'Edit message' });
  await expect(box).toBeFocused();
  await box.fill(`${text} fixed`);
  await box.press('Enter');
  await expect(msg.locator('.cx')).toHaveText(`${text} fixed`);
  await expect(msg.locator('.cedited')).toHaveText('(edited)');
  expect(one(`select (edited_at is not null)::text from chat_messages where body = ${q(`${text} fixed`)}`)).toBe('true');

  await msg.hover();
  await msg.getByRole('button', { name: 'Delete message' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete message' }).click();
  await expect(msg).toHaveCount(0);
  await expect(toast(page)).toContainText('Message deleted');
  expect(one(`select count(*) from chat_messages where body like ${q(`${text}%`)}`)).toBe('0');
});

test('32: other people see no edit or delete on your message, and see the edit live', async ({ as }) => {
  const admin = await as('admin');
  await admin.goto('/chat');
  await expect(admin.locator('#chatIn')).toBeFocused();
  const channel = admin.url().split('/chat/')[1]!;
  const lead = await as('lead');
  await lead.goto(`/chat/${channel}`);
  await expect(lead.locator('#chatIn')).toBeFocused();
  await lead.waitForTimeout(1500); // let the live subscription join
  const text = `E2E live ${uid()}`;
  await admin.locator('#chatIn').fill(text);
  await admin.locator('#chatIn').press('Enter');
  const seen = lead.locator('.cmsg').filter({ hasText: text });
  await expect(seen).toBeVisible({ timeout: 15_000 });
  await seen.hover();
  await expect(seen.getByRole('button', { name: 'Edit message' })).toHaveCount(0);

  const mine = admin.locator('.cmsg.mine').filter({ hasText: text });
  await mine.hover();
  await mine.getByRole('button', { name: 'Edit message' }).click();
  await mine.getByRole('textbox', { name: 'Edit message' }).fill(`${text} v2`);
  await mine.getByRole('button', { name: 'Save' }).click();
  await expect(seen.locator('.cx')).toHaveText(`${text} v2`, { timeout: 15_000 });
  await expect(seen.locator('.cedited')).toBeVisible();
  sql(`delete from chat_messages where body like ${q(`${text}%`)}`);
});

test('32: attachments open in an in-app preview and delete removes the stored files', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/chat');
  await expect(page.locator('#chatIn')).toBeFocused();
  const tag = uid();
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  const chips = page.locator('.cattach .achip2');
  await page.getByTestId('chat-file').setInputFiles([
    { name: `pic-${tag}.png`, mimeType: 'image/png', buffer: png },
    { name: `doc-${tag}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') },
    { name: `notes-${tag}.txt`, mimeType: 'text/plain', buffer: Buffer.from('hello') },
  ]);
  await expect(chips).toHaveCount(3);
  await page.locator('#chatIn').fill(`files ${tag}`);
  await page.locator('#chatIn').press('Enter');
  const msg = page.locator('.cmsg.mine').filter({ hasText: `files ${tag}` });
  await expect(msg).toBeVisible({ timeout: 15_000 });

  await msg.getByRole('button', { name: `Preview pic-${tag}.png` }).click();
  let dialog = page.getByRole('dialog', { name: `pic-${tag}.png` });
  await expect(dialog.locator('.apv-stage img')).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Download' })).toBeVisible();
  await page.keyboard.press('Escape');

  await msg.getByRole('button', { name: `Preview doc-${tag}.pdf` }).click();
  dialog = page.getByRole('dialog', { name: `doc-${tag}.pdf` });
  await expect(dialog.locator('iframe.apv-pdf')).toBeVisible();
  await page.keyboard.press('Escape');

  await msg.getByRole('button', { name: `Preview notes-${tag}.txt` }).click();
  dialog = page.getByRole('dialog', { name: `notes-${tag}.txt` });
  await expect(dialog).toContainText('There is no preview for this type of file');
  await expect(dialog.getByRole('link', { name: 'Download' })).toHaveAttribute('download', `notes-${tag}.txt`);
  await page.keyboard.press('Escape');

  expect(one(`select count(*) from storage.objects where bucket_id = 'chat-attachments' and name like ${q(`%${tag}%`)}`)).toBe('3');
  await msg.hover();
  await msg.getByRole('button', { name: 'Delete message' }).click();
  const confirm = page.getByRole('dialog');
  await expect(confirm).toContainText('along with its attached files');
  await confirm.getByRole('button', { name: 'Delete message' }).click();
  await expect(msg).toHaveCount(0);
  await expect.poll(() => one(`select count(*) from storage.objects where bucket_id = 'chat-attachments' and name like ${q(`%${tag}%`)}`)).toBe('0');
});
