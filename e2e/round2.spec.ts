import { expect, test, toast } from './fixtures';
import { byValue } from './fixtures';
import { one, q, sql, uid } from './db';
import { ACCOUNTS } from './env';

/** QA round 2: items 1 to 8. */

const adminId = () => one(`select id from users_profile where role = 'admin' limit 1`);

test('1: hovering Sign out shows its tooltip without a scrollbar or any movement', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/tracker');
  const btn = page.getByRole('button', { name: 'Sign out' });
  const user = page.locator('.me');
  const a = { btn: await btn.boundingBox(), user: await user.boundingBox() };
  await btn.hover();
  await page.waitForTimeout(400);
  const side = await page.locator('aside.side').evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
  expect(side.sw).toBeLessThanOrEqual(side.cw);
  expect({ btn: await btn.boundingBox(), user: await user.boundingBox() }).toEqual(a);
  // The tooltip is really showing, and inside the sidebar.
  const tip = await btn.evaluate((el) => getComputedStyle(el, '::after').content);
  expect(tip).toContain('Sign out');
});

test('2: a task whose due date falls in the week but in the other month still shows in Weekly, in both months', async ({ as }) => {
  const ws = one('select public.week_start_ist(public.today_ist())');
  const we = one(`select public.week_start_ist(public.today_ist()) + 6`);
  const month = (d: string) => d.slice(0, 7);
  const owner = adminId();
  const [taskId, taskCode] = one(
    `select t.id || ',' || t.task_code from tasks_master t join task_owners o on o.task_id = t.id and o.user_id = '${owner}'
      where t.archived_at is null order by t.sort_order limit 1`,
  ).split(',');
  const picks = sql(
    `select e.id || ',' || c.client_code from tracker_entries e join clients c on c.id = e.client_id
       join client_assignments a on a.client_id = c.id and a.user_id = '${owner}'
      where e.task_id = '${taskId}' and c.archived_at is null order by c.sort_order limit 2`,
  ).map((r) => r.split(','));
  expect(picks.length).toBe(2);
  const saved = sql(
    `select id || '|' || coalesce(due_date::text, '') || '|' || carried_over_count || '|' || coalesce(status::text, '') from tracker_entries where id in ('${picks[0]![0]}','${picks[1]![0]}')`,
  );
  const tab = one(`select coalesce(weekly_tab, short_name) from team_public where id = '${owner}'`)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  try {
    sql(`update tracker_entries set due_date = '${ws}', carried_over_count = 0, status = null, admin_approval = null where id = '${picks[0]![0]}'`);
    sql(`update tracker_entries set due_date = '${we}', carried_over_count = 0, status = null, admin_approval = null where id = '${picks[1]![0]}'`);
    const page = await as('admin');
    for (const m of new Set([month(ws), month(we)])) {
      await page.goto(`/weekly/${tab}?m=${m}`);
      for (const [, client] of picks) {
        await expect(page.locator('tbody tr').filter({ hasText: client! }).filter({ hasText: taskCode! }).first()).toBeVisible();
      }
    }
  } finally {
    for (const row of saved) {
      const [id, due, carried, status] = row.split('|');
      sql(
        `update tracker_entries set due_date = ${due ? q(due) : 'null'}, carried_over_count = ${carried}, status = ${status ? `${q(status)}::public.cell_status` : 'null'} where id = '${id}'`,
      );
    }
  }
});

test('3: Today says whether the Lead step is done or not needed, never "Lead already approved" for an empty approval', async ({ as }) => {
  const owner = adminId();
  const row = one(
    `select e.id || ',' || c.name || ',' || t.title from tracker_entries e join clients c on c.id = e.client_id and c.archived_at is null
       join tasks_master t on t.id = e.task_id and t.archived_at is null
      where public.task_skips_lead_approval(t.id) and e.admin_approval is null and e.status is distinct from 'NA'
        and not exists (select 1 from evidence_links l where l.tracker_entry_id = e.id) limit 1`,
  );
  test.skip(!row, 'no admin-only task in the seed');
  const [entry, , title] = row.split(',');
  const before = one(`select lead_approval::text from tracker_entries where id = '${entry}'`);
  sql(`insert into evidence_links (tracker_entry_id, url, added_by) values ('${entry}', 'https://example.com/e2e-${uid()}', '${owner}')`);
  try {
    const page = await as('admin');
    await page.goto('/today');
    const line = page.locator('#apTbl tr').filter({ hasText: title! });
    await expect(line.first()).toContainText('No Lead step (Admin task)');
    await expect(page.locator('#apTbl')).not.toContainText('Lead already approved');
    await expect(page.locator('.tnote')).toContainText('Lead step is done or not needed');
  } finally {
    sql(`delete from evidence_links where tracker_entry_id = '${entry}' and url like 'https://example.com/e2e-%'`);
    sql(`update tracker_entries set lead_approval = ${before ? q(before) : 'null'} where id = '${entry}'`);
  }
});

test('4: a group with one member says "1 member"', async ({ as }) => {
  const owner = adminId();
  const name = `solo-${uid()}`;
  const id = one(`insert into chat_channels (name, is_dm, is_group, created_by) values ('${name}', false, true, '${owner}') returning id`);
  sql(`insert into chat_members (channel_id, user_id) values ('${id}', '${owner}')`);
  try {
    const page = await as('admin');
    await page.goto(`/chat/${id}`);
    await expect(page.locator('.chead')).toContainText('1 member');
    await expect(page.locator('.chead')).not.toContainText('1 members');
  } finally {
    sql(`delete from chat_channels where id = '${id}'`);
  }
});

test('5: Add phase and Add member show their row at once, dimmed while saving', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/manage?tab=tasks');
  const code = `R${uid().slice(0, 4).toUpperCase()}`;
  const title = `E2E round2 ${uid()}`;
  await page.getByRole('button', { name: '+ Add phase' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add phase' });
  await dialog.getByLabel('Phase code').fill(code);
  await dialog.getByLabel('Phase name').fill('Round 2');
  await dialog.getByLabel('First task').fill(title);
  await dialog.getByRole('button', { name: 'Add phase & task' }).click();
  const t0 = Date.now();
  await expect(byValue(page.locator('#mTasks'), title)).toBeVisible();
  expect(Date.now() - t0).toBeLessThan(1000);
  await expect(dialog).toBeHidden();
  await expect(toast(page)).toContainText(`${code} added`, { timeout: 20_000 });
  await expect(page.locator('#mTasks tr.row-pending')).toHaveCount(0);
  const taskCode = one(`select task_code from tasks_master where title = ${q(title)}`);
  await page.getByRole('button', { name: `Archive ${taskCode}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();

  await page.goto('/manage?tab=team');
  const id = uid();
  const email = `r2-${id}@cadence.test`;
  await page.getByRole('button', { name: '+ Add member' }).click();
  const md = page.getByRole('dialog', { name: 'Add a team member' });
  await md.getByLabel('Full name').fill(`Roundtwo${id} E2E`);
  await md.getByLabel(/Work email/).fill(email);
  await md.getByRole('button', { name: 'Add member' }).click();
  const t1 = Date.now();
  await expect(byValue(page.locator('#mTeam'), `Roundtwo${id} E2E`)).toBeVisible();
  expect(Date.now() - t1).toBeLessThan(1000);
  await expect(page.locator('#mTeam tr.row-pending')).toHaveCount(0, { timeout: 20_000 });
  await page.getByRole('button', { name: `Deactivate Roundtwo${id} E2E` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Deactivate' }).click();
  await expect(byValue(page.locator('#mTeam'), `Roundtwo${id} E2E`)).toHaveCount(0);
  expect(ACCOUNTS.admin.email).toBeTruthy();
});

test('5: an add that the server refuses removes the row and brings the form back with what was typed', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/manage?tab=tasks');
  const existing = one(`select phase_code from tasks_master where archived_at is null order by phase_seq limit 1`);
  const title = `E2E refused ${uid()}`;
  await page.getByRole('button', { name: '+ Add phase' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add phase' });
  await dialog.getByLabel('Phase code').fill(existing);
  await dialog.getByLabel('Phase name').fill('Duplicate code');
  await dialog.getByLabel('First task').fill(title);
  await dialog.getByRole('button', { name: 'Add phase & task' }).click();
  await expect(toast(page)).toContainText('already exists', { timeout: 20_000 });
  await expect(byValue(page.locator('#mTasks'), title)).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Add phase' }).getByLabel('First task')).toHaveValue(title);
});

test('5: uploading a report shows progress while it works', async ({ as }) => {
  const page = await as('admin');
  await page.route('**/storage/v1/object/client-reports/**', async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await page.goto('/reports');
  await page.getByRole('button', { name: 'Upload report' }).click();
  const dialog = page.getByRole('dialog');
  const name = `e2e-r2-${uid()}.pdf`;
  await dialog.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') });
  await dialog.getByRole('button', { name: 'Save report' }).click();
  await expect(dialog.getByRole('status')).toContainText(`Step 1 of 2: uploading ${name}`);
  await expect(dialog.getByRole('button', { name: 'Uploading' })).toBeDisabled();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  // Clean up through the app, so the stored file goes too.
  await page.locator('#repTbl tbody tr').filter({ hasText: name }).getByRole('button', { name: /^Delete .* report$/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete report' }).click();
  await expect(page.locator('#repTbl tbody tr').filter({ hasText: name })).toHaveCount(0);
});

test('6: the day error does not change the row height or its neighbours', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/manage?tab=tasks');
  const rows = page.locator('#mTasks tbody tr');
  const row = rows.first();
  const code = (await row.locator('td:nth-child(3)').innerText()).trim();
  const heights = async () => Promise.all([row.boundingBox(), rows.nth(1).boundingBox()]);
  await expect(row).toBeVisible();
  await page.waitForTimeout(500); // let the page settle (fonts, banners, row flashes) before measuring
  const [h0, n0] = await heights();
  const end = Number(one(`select offset_end_days from tasks_master where task_code = ${q(code)}`));
  const cell = page.getByLabel(`Start day of ${code}`);
  await cell.fill(String(end + 5));
  await cell.press('Enter');
  await expect(page.locator('.cell-err')).toContainText('must be on or after the start day');
  await expect.poll(async () => (await heights()).every(Boolean)).toBe(true);
  const [h1, n1] = await heights();
  expect(Math.abs(h1!.height - h0!.height)).toBeLessThan(0.5);
  expect(Math.abs(n1!.y - n0!.y)).toBeLessThan(2); // a wrapped message used to push rows down by 15px or more
  // The message is a floating note: it is below the cell and as wide as its text, not a narrow column.
  const msg = await page.locator('.cell-err').boundingBox();
  expect(msg!.width).toBeGreaterThan(150);
  // Round 3: nothing clips it. It sits wholly inside the window and the table wrapper grows no scrollbar.
  const vp = page.viewportSize()!;
  expect(msg!.y).toBeGreaterThanOrEqual(0);
  expect(msg!.y + msg!.height).toBeLessThanOrEqual(vp.height);
  const wrap = await page.locator('#mTasks').evaluate((el) => {
    let n: HTMLElement | null = el as HTMLElement;
    while (n && n.scrollHeight <= n.clientHeight + 1 && !n.classList.contains('tbl-wrap')) n = n.parentElement;
    return n && n.classList.contains('tbl-wrap') ? n.scrollHeight - n.clientHeight : 0;
  });
  expect(wrap).toBeLessThanOrEqual(1);
});

test('6 (round 3): near the bottom edge the error flips above the cell and closes on scroll', async ({ as }) => {
  const page = await as('admin');
  await page.setViewportSize({ width: 1440, height: 520 });
  await page.goto('/manage?tab=tasks');
  const row = page.locator('#mTasks tbody tr').last();
  const code = (await row.locator('td:nth-child(3)').innerText()).trim();
  await row.scrollIntoViewIfNeeded();
  const end = Number(one(`select offset_end_days from tasks_master where task_code = ${q(code)}`));
  const cell = page.getByLabel(`Start day of ${code}`);
  await cell.fill(String(end + 5));
  await cell.press('Enter');
  const alert = page.locator('.cell-err');
  await expect(alert).toContainText('must be on or after the start day');
  const a = (await alert.boundingBox())!;
  const c = (await cell.boundingBox())!;
  expect(a.y + a.height).toBeLessThanOrEqual(520);
  expect(a.y).toBeGreaterThanOrEqual(0);
  if (c.y + c.height + a.height + 12 > 520) expect(a.y + a.height).toBeLessThanOrEqual(c.y + 1);
  await page.locator('#mTasks').evaluate((el) => {
    for (let n: HTMLElement | null = el as HTMLElement; n; n = n.parentElement) {
      if (n.scrollHeight > n.clientHeight + 4 && getComputedStyle(n).overflowY !== 'visible') {
        n.scrollTop = Math.max(0, n.scrollTop - 60);
        return;
      }
    }
  });
  await expect(alert).toHaveCount(0);
});

test('7: five quick client-visible toggles leave one activity entry that shows the final value', async ({ as }) => {
  const page = await as('admin');
  const [client, task, entry] = one(
    `select c.client_code || ',' || t.task_code || ',' || e.id from tracker_entries e join clients c on c.id = e.client_id and c.archived_at is null
       join tasks_master t on t.id = e.task_id and t.archived_at is null order by c.sort_order, t.phase_seq, t.sort_order offset 2 limit 1`,
  ).split(',');
  const start = one(`select coalesce(client_visible, false)::text from tracker_entries where id = '${entry}'`) === 'true';
  sql(`delete from activity_log where entity_id = '${entry}' and action = 'client_visible_changed'`);
  await page.goto(`/tracker?client=${client}&task=${task}`);
  const sw = page.locator('.drawer').getByRole('switch', { name: /^Show on the .* portal$/ });
  await expect(sw).toBeVisible();
  for (let i = 0; i < 5; i += 1) await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', String(!start));
  await expect.poll(() => one(`select coalesce(client_visible, false)::text from tracker_entries where id = '${entry}'`)).toBe(String(!start));
  await page.waitForTimeout(1500);
  expect(one(`select count(*) from activity_log where entity_id = '${entry}' and action = 'client_visible_changed'`)).toBe('1');
  expect(one(`select (after ->> 'client_visible') from activity_log where entity_id = '${entry}' and action = 'client_visible_changed'`)).toBe(String(!start));
  // Back to where it began: the entry goes away.
  await sw.click();
  await expect.poll(() => one(`select count(*) from activity_log where entity_id = '${entry}' and action = 'client_visible_changed'`)).toBe('0');
});

test('8: a person\'s Weekly table opens as fast as the Tracker, and the other tabs\' counts fill in afterwards', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/tracker');
  const t0 = Date.now();
  await page.goto('/weekly', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.mtabs a.mtab').first()).toBeVisible();
  const weekly = Date.now() - t0;
  expect(weekly).toBeLessThan(2000);
  await expect(page.locator('.mtabs a.mtab .c').nth(2)).toBeVisible({ timeout: 15_000 });
});
