import { expect, test, toast } from './fixtures';
import { one, q, uid } from './db';

/** Tracker and task drawer: QA items 4, 5, 8, 21, 22, 24 and 31. */

function firstCell() {
  const [client, task] = one(
    `select c.client_code || ',' || t.task_code from clients c, tasks_master t
     where c.archived_at is null and t.archived_at is null order by c.sort_order, t.phase_seq, t.sort_order limit 1`,
  ).split(',');
  return { client: client!, task: task! };
}

const entryWhere = (client: string, task: string) =>
  `client_id = (select id from clients where client_code = ${q(client)}) and task_id = (select id from tasks_master where task_code = ${q(task)})`;

test('4: the drawer opens fast from a hovered cell and a double Enter adds one comment', async ({ as }) => {
  const page = await as('admin');
  const { client, task } = firstCell();
  await page.goto('/tracker');
  const cell = page.locator(`[role=gridcell][aria-label^="${client} ${task} "]`);
  await cell.hover();
  await page.waitForTimeout(400);
  const t0 = Date.now();
  await cell.locator('.dt').click();
  await expect(page.locator('.drawer .crumb .key')).toHaveText(task);
  expect(Date.now() - t0).toBeLessThan(1500);

  const message = `E2E comment ${uid()}`;
  const box = page.getByLabel('Add a comment');
  await box.fill(message);
  await box.press('Enter');
  await box.press('Enter');
  await expect(page.locator('.act.pending')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('.drawer .act').filter({ hasText: message })).toHaveCount(1);
  expect(one(`select count(*) from activity_log where action = 'comment' and message = ${q(message)}`)).toBe('1');
});

test('8: a cell can go back to "-" and stays there', async ({ as }) => {
  const page = await as('admin');
  const { client, task } = firstCell();
  await page.goto('/tracker');
  const select = page.getByLabel(`Tracker status for ${client} ${task}`);
  await select.selectOption('Due');
  await select.selectOption('');
  await expect(select).toHaveValue('');
  await expect.poll(() => one(`select coalesce(status::text, 'null') from tracker_entries where ${entryWhere(client, task)}`)).toBe('null');
  await page.waitForTimeout(2000);
  await expect(select).toHaveValue('');
  await page.reload();
  await expect(page.getByLabel(`Tracker status for ${client} ${task}`)).toHaveValue('');
});

test('5: quick client-visible toggles in the drawer end where the screen shows', async ({ as }) => {
  const page = await as('admin');
  const { client, task } = firstCell();
  await page.goto(`/tracker?client=${client}&task=${task}`);
  const sw = page.locator('.drawer').getByRole('switch', { name: /^Show on the .* portal$/ });
  await expect(sw).toBeVisible();
  const start = (await sw.getAttribute('aria-checked')) === 'true';
  await sw.click();
  await sw.click();
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', String(!start));
  await expect.poll(() => one(`select client_visible from tracker_entries where ${entryWhere(client, task)}`)).toBe(!start ? 't' : 'f');
  await page.waitForTimeout(1500);
  await expect(sw).toHaveAttribute('aria-checked', String(!start));
  await sw.click();
  await expect.poll(() => one(`select client_visible from tracker_entries where ${entryWhere(client, task)}`)).toBe(start ? 't' : 'f');
});

test('21: a rejected proof link keeps the typed text and shows why', async ({ as }) => {
  const page = await as('admin');
  const { client, task } = firstCell();
  await page.goto(`/tracker?client=${client}&task=${task}`);
  await page.locator('.drawer').getByRole('button', { name: 'Add link' }).click();
  const input = page.getByLabel('New proof link');
  await input.fill('http://localhost/private');
  await input.press('Enter');
  await expect(page.locator('#drawer-link-error')).toContainText('private');
  await expect(input).toHaveValue('http://localhost/private');
});

test('24: All counts cells like the other chips, and filters survive a reload', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/tracker');
  const group = page.getByRole('group', { name: 'Filter by status' });
  const n = async (label: string) => Number((await group.getByRole('button', { name: new RegExp(`^${label}`) }).locator('.n').innerText()).replace(/\D/g, ''));
  const all = await n('All');
  const sum = (await n('Done')) + (await n('Due')) + (await n('NA')) + (await n('Not marked'));
  expect(all).toBe(sum);

  await group.getByRole('button', { name: /^Due/ }).click();
  await page.getByLabel('Window').selectOption('any');
  await expect(page).toHaveURL(/status=Due/);
  await expect(page).toHaveURL(/window=any/);
  await page.reload();
  await expect(page.getByRole('group', { name: 'Filter by status' }).getByRole('button', { name: /^Due/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Window')).toHaveValue('any');
});

test('22: long "When" headers have a tooltip', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/tracker');
  const header = page.locator('.trk-wh').first();
  await expect(header).toHaveAttribute('title', /.+/);
});

test('31: a proof link added in the Tracker shows in the Weekly table live', async ({ as }) => {
  const weekly = await as('member');
  await weekly.goto('/weekly');
  const row = weekly.locator('tbody tr').filter({ has: weekly.locator('button.wtask') }).first();
  await expect(row).toBeVisible();
  const clientCode = (await row.locator('td:nth-child(2) .text-muted').innerText()).trim();
  const taskCode = (await row.locator('td:nth-child(3) .text-muted').innerText()).trim().split(' ')[0]!;

  const tracker = await as('admin');
  await tracker.goto(`/tracker?client=${clientCode}&task=${taskCode}`);
  const url = `https://example.com/e2e-${uid()}`;
  await tracker.locator('.drawer').getByRole('button', { name: 'Add link' }).click();
  await tracker.getByLabel('New proof link').fill(url);
  await tracker.getByLabel('New proof link').press('Enter');
  await expect(toast(tracker)).toContainText('Proof link added');
  await expect(tracker.locator('.drawer .evc a', { hasText: url })).toBeVisible();

  // No reload on the Weekly page: Realtime brings the same link in.
  await expect(weekly.locator(`a[href="${url}"]`)).toBeVisible({ timeout: 15_000 });

  // And removing it in the Tracker removes it from Weekly too (one source of truth).
  await tracker.getByRole('button', { name: `Remove link ${url}` }).click();
  await expect(weekly.locator(`a[href="${url}"]`)).toHaveCount(0, { timeout: 15_000 });
});
