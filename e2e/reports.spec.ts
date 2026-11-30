import { expect, test, toast } from './fixtures';
import { one, q, sql, uid } from './db';

/** Client 360 and Client reports: QA items 16, 17 and 33. */

function secondClient() {
  const [id, code] = one(
    `select id || ',' || client_code from clients where archived_at is null order by sort_order offset 1 limit 1`,
  ).split(',');
  return { id: id!, code: code! };
}

test('16: Client 360 and the Upload dialog open on the client you came from', async ({ as }) => {
  const page = await as('admin');
  const c = secondClient();
  await page.goto(`/clients/${c.code}`);
  await expect(page.getByLabel('Client', { exact: true })).toHaveValue(c.code);

  await page.goto('/clients');
  await expect(page).toHaveURL(new RegExp(`/clients/${c.code}$`));

  await page.goto('/reports');
  await page.getByRole('button', { name: 'Upload report' }).click();
  await expect(page.getByRole('dialog').getByLabel('Client', { exact: true })).toHaveValue(c.id);
});

test('17 and 33: an uploaded PDF shows at once, and a Lead can delete it with its file', async ({ as }) => {
  const admin = await as('admin');
  const c = secondClient();
  await admin.goto(`/clients/${c.code}`);
  await admin.goto('/reports');
  await admin.getByRole('button', { name: 'Upload report' }).click();
  const dialog = admin.getByRole('dialog');
  const name = `e2e-${uid()}.pdf`;
  await dialog.locator('input[type=file]').setInputFiles({
    name,
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n'),
  });
  const t0 = Date.now();
  await dialog.getByRole('button', { name: 'Save report' }).click();
  const row = admin.locator('#repTbl tbody tr').filter({ hasText: name });
  await expect(row).toBeVisible();
  expect(Date.now() - t0).toBeLessThan(4000);
  await expect(toast(admin)).toContainText('Report saved');

  const path = one(`select storage_path from client_reports where file_name = ${q(name)}`).replace(/^client-reports\//, '');
  expect(one(`select count(*) from storage.objects where bucket_id = 'client-reports' and name = ${q(path)}`)).toBe('1');

  // A member who is not a Lead sees no Delete.
  const member = await as('member');
  await member.goto('/reports');
  await expect(member.locator('#repTbl tbody tr').filter({ hasText: name })).toBeVisible();
  await expect(member.getByRole('button', { name: /^Delete .* report$/ })).toHaveCount(0);

  // A Lead deletes it after confirming.
  const lead = await as('lead');
  await lead.goto('/reports');
  const leadRow = lead.locator('#repTbl tbody tr').filter({ hasText: name });
  await leadRow.getByRole('button', { name: /^Delete .* report$/ }).click();
  const confirm = lead.getByRole('dialog');
  await expect(confirm).toContainText('cannot be undone');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(leadRow).toBeVisible();
  await leadRow.getByRole('button', { name: /^Delete .* report$/ }).click();
  await lead.getByRole('dialog').getByRole('button', { name: 'Delete report' }).click();
  await expect(leadRow).toHaveCount(0);
  await expect(toast(lead)).toContainText('report deleted');
  expect(one(`select count(*) from client_reports where file_name = ${q(name)}`)).toBe('0');
  expect(one(`select count(*) from storage.objects where bucket_id = 'client-reports' and name = ${q(path)}`)).toBe('0');

  // Live for everyone else, and gone from the portal source of truth.
  await expect(admin.locator('#repTbl tbody tr').filter({ hasText: name })).toHaveCount(0, { timeout: 15_000 });
  sql('select 1');
});
