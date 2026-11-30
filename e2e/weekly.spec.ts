import { expect, test, toast } from './fixtures';
import { one, sql } from './db';

/** Weekly and Weekly links: QA items 17 and 23. */

test('17: "+ Add this week\'s" responds at once, shows the new week, and edits confirm with a toast', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/weekly-links');
  const before = Number(one('select count(*) from weekly_link_weeks'));
  const add = page.getByRole('button', { name: /Add this week/ });
  const t0 = Date.now();
  await add.click();
  await expect(toast(page)).toContainText('added', { timeout: 5000 });
  expect(Date.now() - t0).toBeLessThan(4000);
  const newest = one('select id || \'|\' || week_label from weekly_link_weeks order by created_at desc limit 1').split('|');
  try {
    expect(Number(one('select count(*) from weekly_link_weeks'))).toBe(before + 1);
    const block = page.locator('section.week').first();
    await expect(block.locator('.wk-h b')).toHaveText(newest[1]!);
    await expect(block.getByLabel('Links / Platforms').first()).toBeFocused();

    await block.getByLabel('Client type').first().selectOption({ index: 1 });
    await expect(toast(page)).toContainText('Client type saved');
    await block.getByLabel('Keywords').first().fill('e2e keyword');
    await block.getByLabel('Keywords').first().blur();
    await expect(toast(page)).toContainText('Saved');
  } finally {
    sql(`delete from weekly_links where week_id = '${newest[0]}'`);
    sql(`delete from weekly_link_weeks where id = '${newest[0]}'`);
  }
});

test('23: Weekly subtitles no longer mention v1.01', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/weekly');
  await expect(page.locator('.page-sub, .ph-sub, header').first()).toBeVisible();
  await expect(page.locator('body')).not.toContainText('v1.01');
  const member = await as('member');
  await member.goto('/weekly');
  await expect(member.locator('body')).not.toContainText('v1.01');
});
