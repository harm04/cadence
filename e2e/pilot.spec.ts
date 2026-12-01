import { expect, test } from './fixtures';
import { one } from './db';

/** Pilot: QA items 15 and 26. */

const FAKE = /Northshore|Harbor Lights|Maplewood/;

test('15: "How many clients" is answered from the database, with no made-up names', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/tracker');
  await page.locator('.pilot-btn').click();
  await expect(page.getByLabel('Suggested prompts')).toBeVisible();
  await expect(page.getByLabel('Suggested prompts')).not.toContainText(FAKE);

  const n = one('select count(*) from clients where archived_at is null');
  await page.getByLabel('Message Pilot').fill('How many clients do we have?');
  await page.getByLabel('Message Pilot').press('Enter');
  const answer = page.locator('.ai-msg.bot:not(.ai-wait) .ai-text').last();
  await expect(answer).toContainText(n, { timeout: 20_000 });
  await expect(answer).toContainText(/clients?/);
  await expect(page.locator('.ai-msgs, .ai-list, body')).not.toContainText(FAKE);
});

test('15: a question Pilot cannot answer without AI says so plainly', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/tracker');
  await page.locator('.pilot-btn').click();
  await page.getByLabel('Message Pilot').fill('Write a poem about our week');
  await page.getByLabel('Message Pilot').press('Enter');
  const answer = page.locator('.ai-msg.bot:not(.ai-wait) .ai-text').last();
  await expect(answer).toContainText(/Pilot AI (is not configured|did not answer|could not reach the model)|I can answer from Cadence data/, { timeout: 20_000 });
  await expect(answer).not.toContainText(FAKE);
});

test('26: the "You" label sits above the message text, not on it', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/tracker');
  await page.locator('.pilot-btn').click();
  await page.getByLabel('Message Pilot').fill('Which tasks are overdue?');
  await page.getByLabel('Message Pilot').press('Enter');
  const mine = page.locator('.ai-msg.mine').last();
  await expect(mine).toBeVisible();
  // Measure both in one frame, after the bubble's entry motion has finished.
  await page.waitForTimeout(400);
  const gap = await mine.evaluate((el) => {
    const who = el.querySelector('.ai-who')!.getBoundingClientRect();
    const text = el.querySelector('.ai-text')!.getBoundingClientRect();
    return text.top - who.bottom;
  });
  expect(gap).toBeGreaterThanOrEqual(-0.5);
});
