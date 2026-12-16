import { expect, test } from './fixtures';
import { one, sql } from './db';

/** Round 12: Slack on/off switches on Ops & playbook. Local test database only; no webhook is called. */
test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  sql(`update app_settings set slack_enabled = true, slack_due_reminder_enabled = true, slack_carry_over_enabled = true, slack_health_enabled = true where id = 1`);
});
test.afterAll(() => {
  sql(`update app_settings set slack_enabled = true, slack_due_reminder_enabled = true, slack_carry_over_enabled = true, slack_health_enabled = true where id = 1`);
});

test('an Admin sees the switches, turns the master off, it stays off after a reload, then back on', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/ops');
  await page.waitForTimeout(800);
  const card = page.getByTestId('slack-card');
  await expect(card).toContainText("When off, Cadence won't post any messages to Slack.");
  const master = card.getByRole('switch', { name: 'Slack notifications' });
  await expect(master).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('slack-state')).toHaveText('On');
  for (const n of ['Due tomorrow reminder', 'Week-end carry over', 'Proof link health']) await expect(card.getByRole('switch', { name: n })).toBeEnabled();

  // A per-type switch saves on its own and keeps its value when the master is off.
  await card.getByRole('switch', { name: 'Proof link health' }).click();
  await expect.poll(() => one(`select slack_health_enabled from app_settings where id = 1`)).toBe('f');

  await master.click();
  await expect(page.locator('.toasts')).toContainText('Slack notifications turned off');
  await expect.poll(() => one(`select slack_enabled from app_settings where id = 1`)).toBe('f');
  await expect(page.getByTestId('slack-state')).toHaveText('Off');
  for (const n of ['Due tomorrow reminder', 'Week-end carry over', 'Proof link health']) await expect(card.getByRole('switch', { name: n })).toBeDisabled();

  await page.reload();
  await page.waitForTimeout(800);
  await expect(page.getByTestId('slack-card').getByRole('switch', { name: 'Slack notifications' })).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('slack-state')).toHaveText('Off');

  await page.getByTestId('slack-card').getByRole('switch', { name: 'Slack notifications' }).click();
  await expect(page.locator('.toasts')).toContainText('Slack notifications turned on');
  await expect.poll(() => one(`select slack_enabled from app_settings where id = 1`)).toBe('t');
  // Saved values come back: the health switch is still off.
  await expect(page.getByTestId('slack-card').getByRole('switch', { name: 'Proof link health' })).toHaveAttribute('aria-checked', 'false');
  await page.getByTestId('slack-card').getByRole('switch', { name: 'Proof link health' }).click();
  await expect.poll(() => one(`select slack_health_enabled from app_settings where id = 1`)).toBe('t');
});

test('a Lead does not get the Slack switches', async ({ as }) => {
  const page = await as('lead');
  await page.goto('/ops');
  await expect(page.getByTestId('slack-card')).toHaveCount(0);
});
