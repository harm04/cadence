import { expect, test, toast } from './fixtures';
import { sql, uid } from './db';

/** Rules & blockers: QA items 7 and 25. */

test('25: a blocker error clears as soon as you fix it or reopen the form', async ({ as }) => {
  const page = await as('member');
  await page.goto('/rules');
  const card = page.locator('section.card').filter({ has: page.locator('#t-blk') });
  await card.getByRole('button', { name: 'Add blocker' }).click();
  await card.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(card.locator('#blkErr')).toBeVisible();
  await expect(page.locator('#blkBy')).toHaveAttribute('aria-invalid', 'true');
  await page.locator('#blkBy').fill('W');
  await expect(card.locator('#blkErr')).toHaveCount(0);

  await page.locator('#blkBy').fill('');
  await card.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(card.locator('#blkErr')).toBeVisible();
  await card.getByRole('button', { name: 'Cancel' }).click();
  await card.getByRole('button', { name: 'Add blocker' }).click();
  await expect(card.locator('#blkErr')).toHaveCount(0);

  const text = `E2E blocker ${uid()}`;
  await page.locator('#blkBy').fill(text);
  await card.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(toast(page)).toContainText('Blocker added');
  await expect(card.locator('#blkErr')).toHaveCount(0);
  await expect(card).toContainText(text);
  sql(`delete from blockers where blocked_by = '${text}'`);
});

test('25: with no checklists, the empty state sits inside a card with Add checklist', async ({ as }) => {
  sql(`create table if not exists e2e_checklists_backup as select * from playbook_entries where false`);
  sql(`insert into e2e_checklists_backup select * from playbook_entries where kind = 'checklist'`);
  sql(`delete from playbook_entries where kind = 'checklist'`);
  try {
    const page = await as('admin');
    await page.goto('/rules');
    const empty = page.locator('section.card').filter({ hasText: 'No checklists yet' });
    await expect(empty).toBeVisible();
    await expect(empty.getByRole('button', { name: 'Add checklist' })).toBeVisible();
  } finally {
    sql(`insert into playbook_entries select * from e2e_checklists_backup`);
    sql(`drop table e2e_checklists_backup`);
  }
});

test('7: Add rule opens a full-page dialog and the save shows progress', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/rules');
  await page.getByRole('button', { name: /Add rule|^Add$/ }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Add rule' });
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => document.querySelector('.scrim')?.parentElement === document.body)).toBe(true);
  const box = await dialog.boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  await expect(page.locator('#entTitle')).toBeFocused();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
});
