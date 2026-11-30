import { byValue, expect, test, toast } from './fixtures';
import { one, q, sql, uid } from './db';
import { ACCOUNTS } from './env';

/** Manage: QA items 1, 2, 3, 5, 6, 9, 10, 11, 12, 13, 20, 22, 23, 30 and 34. */

const clientsTable = '#mClients';

test.describe('Manage > Clients', () => {
  test('3, 11, 30: Add client shows the row at once, at the bottom, once, and blocks duplicate names', async ({ as }) => {
    const page = await as('admin');
    await page.goto('/manage?tab=clients');
    const name = `E2E Client ${uid()}`;
    const before = Number(one('select count(*) from clients'));

    await page.getByRole('button', { name: '+ Add client' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add client' });
    // 28: focus starts in the first field, not on Close.
    await expect(dialog.getByLabel('Client name')).toBeFocused();
    await dialog.getByLabel('Client name').fill(name);
    const add = dialog.getByRole('button', { name: 'Add client' });
    await add.dblclick();
    await expect(dialog).toBeHidden();

    // Appears without a reload, as the last row.
    const last = page.locator(`${clientsTable} tbody tr`).last();
    await expect(last.getByLabel(/^Name of PXL-/)).toHaveValue(name);
    await expect(toast(page)).toContainText(name);
    expect(Number(one('select count(*) from clients'))).toBe(before + 1);

    // 11: same name with other case is refused inline.
    await page.getByRole('button', { name: '+ Add client' }).click();
    await dialog.getByLabel('Client name').fill(name.toUpperCase());
    await expect(dialog.getByRole('alert')).toContainText('is already called');
    await expect(dialog.getByRole('button', { name: 'Add client' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    // 30: ascending, the new client code is the highest and listed last.
    const codes = await page.locator(`${clientsTable} tbody tr td:nth-child(2)`).allInnerTexts();
    expect(codes.at(-1)).toBe(one(`select client_code from clients where name = ${q(name)}`));
  });

  test('12: renaming a client names the new record in the toast; 10: empty name reverts with a message', async ({ as }) => {
    const page = await as('admin');
    const name = `E2E Rename ${uid()}`;
    const code = one(`select client_code from clients where archived_at is null order by sort_order desc limit 1`);
    const original = one(`select name from clients where client_code = ${q(code)}`);
    await page.goto('/manage?tab=clients');
    const cell = page.getByLabel(`Name of ${code}`);
    await cell.fill(name);
    await cell.press('Enter');
    await expect(toast(page)).toContainText(`${code} ${name} saved`);
    expect(one(`select name from clients where client_code = ${q(code)}`)).toBe(name);

    await cell.fill('');
    await cell.press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'Name the client.' })).toBeVisible();
    await expect(page.getByLabel(`Name of ${code}`)).toHaveValue(name);

    await page.getByLabel(`Name of ${code}`).fill(original);
    await page.getByLabel(`Name of ${code}`).press('Enter');
    await expect(toast(page)).toContainText(`${code} ${original} saved`);
  });

  test('13: archive asks first, hides the client, and Undo restores it', async ({ as }) => {
    const page = await as('admin');
    await page.goto('/manage?tab=clients');
    await page.getByRole('button', { name: '+ Add client' }).click();
    const name = `E2E Archive ${uid()}`;
    await page.getByRole('dialog').getByLabel('Client name').fill(name);
    await page.getByRole('dialog').getByRole('button', { name: 'Add client' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();

    await page.getByRole('button', { name: `Archive ${name}` }).click();
    const confirm = page.getByRole('dialog', { name: `Archive ${name}?` });
    await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await confirm.getByRole('button', { name: 'Archive' }).click();
    await expect(confirm).toBeHidden();
    await expect(byValue(page.locator(clientsTable), name)).toHaveCount(0);
    expect(one(`select archived_at is not null from clients where name = ${q(name)}`)).toBe('t');

    await toast(page).getByRole('button', { name: 'Undo' }).click();
    await expect(byValue(page.locator(clientsTable), name)).toHaveCount(1);
    expect(one(`select archived_at is null from clients where name = ${q(name)}`)).toBe('t');

    // Archive for good so later runs stay tidy; it shows under Archived clients.
    await page.getByRole('button', { name: `Archive ${name}` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
    await page.locator('details.arch summary').first().click();
    await expect(page.locator('details.arch')).toContainText(name);
  });

  test('22: the clients table has no tiny inner scroll area and an empty Assigned team shows + Assign', async ({ as }) => {
    const page = await as('admin');
    await page.goto('/manage?tab=clients');
    const wrap = page.locator('.tbl-wrap').first();
    const { scroll, client } = await wrap.evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight }));
    expect(scroll).toBeLessThanOrEqual(client + 1);
    await expect(page.locator(`${clientsTable} select.asel`).first()).toContainText('+ Assign');
  });
});

test.describe('Manage > Tasks', () => {
  test('9: start after end is refused, the cell keeps the stored value, and negatives are refused', async ({ as }) => {
    const page = await as('admin');
    await page.goto('/manage?tab=tasks');
    const row = page.locator('#mTasks tbody tr').first();
    const code = (await row.locator('td:nth-child(3)').innerText()).trim();
    const [start, end] = sql(`select offset_days || ',' || offset_end_days from tasks_master where task_code = ${q(code)}`)[0]!.split(',').map(Number);

    const startCell = page.getByLabel(`Start day of ${code}`);
    await startCell.fill(String(end! + 5));
    await startCell.press('Enter');
    await expect(page.locator('.cell-err')).toContainText('must be on or after the start day');
    await expect(page.getByLabel(`Start day of ${code}`)).toHaveValue(String(start));
    expect(one(`select offset_days from tasks_master where task_code = ${q(code)}`)).toBe(String(start));

    await page.getByLabel(`Start day of ${code}`).fill('-3');
    await page.getByLabel(`Start day of ${code}`).press('Enter');
    await expect(page.locator('.cell-err')).toContainText('0 or more');
    await expect(page.getByLabel(`Start day of ${code}`)).toHaveValue(String(start));
  });

  test('9: Owner is chosen from the team and When from labels that match the days', async ({ as }) => {
    const page = await as('admin');
    await page.goto('/manage?tab=tasks');
    const row = page.locator('#mTasks tbody tr').first();
    const code = (await row.locator('td:nth-child(3)').innerText()).trim();
    await expect(page.getByLabel(`Owner of ${code}`)).toHaveCount(0);
    await expect(page.getByLabel(`Add an owner to ${code}`)).toBeVisible();
    const options = await page.getByLabel(`When for ${code}`).locator('option').allInnerTexts();
    expect(options.length).toBeGreaterThan(0);
    for (const o of options) expect(o).toMatch(/^(Day \d+|Days \d+-\d+|By Day \d+)( after onboarding)?$/i);
  });

  test('6: Add phase adds a second phase with its first task; 13: archiving the task asks first', async ({ as }) => {
    const page = await as('admin');
    await page.goto('/manage?tab=tasks');
    const code = `Q${uid().slice(0, 4).toUpperCase()}`;
    const title = `E2E phase task ${uid()}`;
    await page.getByRole('button', { name: '+ Add phase' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add phase' });
    await dialog.getByLabel('Phase code').fill(code);
    await dialog.getByLabel('Phase name').fill('E2E phase');
    await dialog.getByLabel('First task').fill(title);
    await dialog.getByRole('button', { name: 'Add phase & task' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('group', { name: 'Phase' }).getByRole('button', { name: new RegExp(code) })).toHaveAttribute('aria-pressed', 'true');
    await expect(byValue(page.locator('#mTasks'), title)).toBeVisible();

    const taskCode = one(`select task_code from tasks_master where title = ${q(title)}`);
    await page.getByRole('button', { name: `Archive ${taskCode}` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
    await expect(byValue(page.locator('#mTasks'), title)).toHaveCount(0);
    expect(one(`select archived_at is not null from tasks_master where task_code = ${q(taskCode)}`)).toBe('t');
  });

  test('3: + Add task shows the new row at once and is disabled while it saves', async ({ as }) => {
    const page = await as('admin');
    await page.goto('/manage?tab=tasks');
    const rows = page.locator('#mTasks tbody tr');
    const before = await rows.count();
    const btn = page.getByRole('button', { name: '+ Add task' });
    await btn.click();
    await expect(page.getByRole('button', { name: 'Adding' })).toBeDisabled();
    await expect(rows).toHaveCount(before + 1);
    const code = (await rows.last().locator('td:nth-child(3)').innerText()).trim();
    await page.getByRole('button', { name: `Archive ${code}` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
    await expect(rows).toHaveCount(before);
  });
});

test.describe('Manage > Team', () => {
  test('34: an Admin can show, copy and reset a password, with clear results', async ({ as }) => {
    const page = await as('admin');
    await page.goto('/manage?tab=team');
    const row = page.locator('#mTeam tbody tr').filter({ has: page.getByLabel('Name of Member 7') });
    await row.getByRole('button', { name: 'Show password' }).click();
    const value = row.getByTestId('pw-value');
    await expect(value).not.toHaveText(/•|Loading/);
    const shown = (await value.innerText()).trim();
    expect(shown.length).toBeGreaterThanOrEqual(8);

    await row.getByRole('button', { name: 'Copy password' }).click();
    await expect(toast(page)).toContainText('copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shown);

    // Reset to a generated one, then back to the seeded password so other tests can sign in.
    await row.getByRole('button', { name: 'Reset password' }).click();
    await row.getByRole('button', { name: 'Generate new' }).click();
    const input = row.getByLabel(/^New password for/);
    await expect(input).not.toHaveValue('');
    const generated = await input.inputValue();
    await row.getByRole('button', { name: 'Save' }).click();
    await expect(row.getByRole('status')).toContainText('Saved');
    await expect(value).toHaveText(generated);

    const original = (await import('./env')).env.CADENCE_PASSWORD_MEMBER_7 ?? '';
    await row.getByRole('button', { name: 'Reset password' }).click();
    await row.getByLabel(/^New password for/).fill(original);
    await row.getByRole('button', { name: 'Save' }).click();
    await expect(value).toHaveText(original);
  });

  test('34: too-short passwords are refused inline', async ({ as }) => {
    const page = await as('admin');
    await page.goto('/manage?tab=team');
    const row = page.locator('#mTeam tbody tr').filter({ has: page.getByLabel('Name of Member 6') });
    await row.getByRole('button', { name: 'Reset password' }).click();
    await row.getByLabel(/^New password for/).fill('short');
    await row.getByRole('button', { name: 'Save' }).click();
    await expect(row.getByRole('alert')).toContainText('at least 8 characters');
    await row.getByRole('button', { name: 'Cancel' }).click();
  });

  test('34: non-admins never reach passwords', async ({ as }) => {
    const page = await as('lead');
    const res = await page.goto('/manage?tab=team');
    expect(res?.status()).toBeLessThan(500);
    await expect(page.getByText('No access')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show password' })).toHaveCount(0);
  });

  test('1, 2, 20: Add member validates the email inline, closes on success, saves the password, and can be deactivated', async ({ as }) => {
    const page = await as('admin');
    await page.goto('/manage?tab=team');
    const id = uid();
    await page.getByRole('button', { name: '+ Add member' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a team member' });
    await expect(dialog.getByLabel('Full name')).toBeFocused();
    await dialog.getByLabel('Full name').fill(`Tester${id} E2E`);
    await dialog.getByLabel(/Work email/).fill('not-an-email');
    await dialog.getByLabel(/Work email/).blur();
    await expect(dialog.getByRole('alert')).toContainText('valid email');
    await expect(dialog.getByRole('button', { name: 'Add member' })).toBeDisabled();

    await dialog.getByLabel(/Work email/).fill(ACCOUNTS.member.email);
    await expect(dialog.getByRole('alert')).toContainText('already has an account');

    const email = `tester-${id}@cadence.test`;
    await dialog.getByLabel(/Work email/).fill(email);
    await dialog.getByRole('button', { name: 'Add member' }).click();
    await expect(dialog).toBeHidden({ timeout: 20_000 });
    await expect(byValue(page.locator('#mTeam'), `Tester${id} E2E`)).toBeVisible();
    expect(one(`select password_display_encrypted_for_admin_handoff is not null from users_profile where work_email = ${q(email)}`)).toBe('t');

    const row = page.locator('#mTeam tbody tr').filter({ has: byValue(page, `Tester${id} E2E`) });
    await row.getByRole('button', { name: 'Show password' }).click();
    await expect(row.getByTestId('pw-value')).not.toHaveText(/•|Loading/);

    await page.getByRole('button', { name: `Deactivate Tester${id} E2E` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Deactivate' }).click();
    await expect(byValue(page.locator('#mTeam'), `Tester${id} E2E`)).toHaveCount(0);
    expect(one(`select is_active from users_profile where work_email = ${q(email)}`)).toBe('f');
  });

  test('5: two quick Lead toggles end where the screen shows', async ({ as }) => {
    const page = await as('admin');
    await page.goto('/manage?tab=team');
    const sw = page.getByRole('switch', { name: 'Team Member 6 is a Lead' });
    const start = one(`select is_lead from users_profile where short_name = 'Member 6'`) === 't';
    await sw.click();
    await sw.click();
    await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', String(!start));
    await expect.poll(() => one(`select is_lead from users_profile where short_name = 'Member 6'`), { timeout: 15_000 }).toBe(!start ? 't' : 'f');
    await page.waitForTimeout(1500);
    expect(one(`select is_lead from users_profile where short_name = 'Member 6'`)).toBe(!start ? 't' : 'f');
    await sw.click();
    await expect.poll(() => one(`select is_lead from users_profile where short_name = 'Member 6'`)).toBe(start ? 't' : 'f');
  });

  test('23: project counts are pluralised correctly', async ({ as }) => {
    const page = await as('admin');
    await page.goto('/manage?tab=team');
    const labels = await page.locator('#mTeam button', { hasText: 'View all' }).allInnerTexts();
    for (const l of labels) {
      expect(l).not.toMatch(/^1 projects/);
      expect(l).not.toMatch(/^(0|[2-9]|\d{2,}) project /);
    }
  });
});
