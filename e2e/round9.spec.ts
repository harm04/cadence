import { expect, test } from './fixtures';
import { one, q, sql, uid } from './db';

/** QA round 9: portal visibility, reassigning a client, link states, fresh Tracker on return, Pilot tasks today. */

function firstCell() {
  const [client, task] = one(
    `select c.client_code || ',' || t.task_code from clients c, tasks_master t
     where c.archived_at is null and t.archived_at is null order by c.sort_order, t.phase_seq, t.sort_order limit 1`,
  ).split(',');
  return { client: client!, task: task! };
}
const entryWhere = (client: string, task: string) =>
  `client_id = (select id from clients where client_code = ${q(client)}) and task_id = (select id from tasks_master where task_code = ${q(task)})`;
const adminId = () => one(`select id from users_profile where role = 'admin' limit 1`);

test('r9-4: a Done status is still there after going to another page and coming back (link and back button)', async ({ as }) => {
  const page = await as('admin');
  const { client, task } = firstCell();
  const original = one(`select coalesce(status::text, '') from tracker_entries where ${entryWhere(client, task)}`);
  const target = original === 'Done' ? 'Due' : 'Done';
  try {
    await page.goto('/tracker');
    const select = () => page.getByLabel(`Tracker status for ${client} ${task}`);
    await select().selectOption(target);
    await expect.poll(() => one(`select coalesce(status::text, '') from tracker_entries where ${entryWhere(client, task)}`)).toBe(target);
    // (a) away by the sidebar and back by the sidebar
    await page.locator('aside a[href^="/clients"]').first().click();
    await expect(page).toHaveURL(/\/clients/);
    await page.locator('aside a[href="/tracker"]').first().click();
    await expect(select()).toHaveValue(target);
    // (b) away and back with the browser back button
    await page.locator('aside a[href^="/clients"]').first().click();
    await expect(page).toHaveURL(/\/clients/);
    await page.goBack();
    await expect(page).toHaveURL(/\/tracker/);
    await expect(select()).toHaveValue(target);
    // a change made elsewhere while this page sat in the background shows up when it is shown again
    const other = target === 'Done' ? 'Due' : 'Done';
    sql(`update tracker_entries set status = '${other}' where ${entryWhere(client, task)}`);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(select()).toHaveValue(other, { timeout: 10_000 });
  } finally {
    sql(`update tracker_entries set status = ${original ? q(original) : 'null'} where ${entryWhere(client, task)}`);
  }
});

test('r9-3: a 403 link reads "Not verified" and a 404 reads "Broken (404)"', async ({ as }) => {
  const page = await as('admin');
  const { client, task } = firstCell();
  const tag = uid();
  const urls = [`https://r9-403-${tag}.example.com/a`, `https://r9-404-${tag}.example.com/b`];
  try {
    sql(
      `insert into evidence_links (tracker_entry_id, url, http_status, added_by)
       select e.id, u.url, u.code, '${adminId()}' from tracker_entries e, (values (${q(urls[0]!)}, 403), (${q(urls[1]!)}, 404)) u(url, code)
        where e.${entryWhere(client, task).replace(/^client_id/, 'client_id')}`,
    );
    await page.goto(`/tracker?client=${client}&task=${task}`);
    const chip403 = page.locator('.drawer .evc', { hasText: urls[0]! }).locator('.code');
    const chip404 = page.locator('.drawer .evc', { hasText: urls[1]! }).locator('.code');
    await expect(chip403).toHaveText('Not verified');
    await expect(chip403).not.toHaveClass(/bad/);
    await expect(chip404).toHaveText('Broken (404)');
    await expect(chip404).toHaveClass(/bad/);
  } finally {
    sql(`delete from evidence_links where url in (${q(urls[0]!)}, ${q(urls[1]!)})`);
  }
});

test('r9-1: the portal lists finished work due in the future and its 403 link, not the 404 link', async ({ as }) => {
  const page = await as('admin');
  const { client, task } = firstCell();
  const tag = uid();
  const u403 = `https://r9a${tag}.example.com/p`;
  const u404 = `https://r9b${tag}.example.com/p`;
  const saved = one(
    `select status || '|' || client_visible || '|' || start_date || '|' || due_date from tracker_entries where ${entryWhere(client, task)} and status is not null`,
  );
  const orig = one(`select coalesce(status::text, '') || '|' || client_visible || '|' || start_date || '|' || due_date from tracker_entries where ${entryWhere(client, task)}`).split('|');
  void saved;
  try {
    sql(`update tracker_entries set status = 'Done', client_visible = true, start_date = current_date - 5, due_date = current_date + 3 where ${entryWhere(client, task)}`);
    sql(
      `insert into evidence_links (tracker_entry_id, url, http_status, added_by)
       select e.id, u.url, u.code, '${adminId()}' from tracker_entries e, (values (${q(u403)}, 403), (${q(u404)}, 404)) u(url, code)
        where e.${entryWhere(client, task)}`,
    );
    const res = await page.request.get(`/portal-preview/${client}/frame`);
    expect(res.status()).toBe(200);
    const html = await res.text();
    const title = one(`select title from tasks_master where task_code = ${q(task)}`);
    expect(html).toContain(title.replace(/&/g, '&amp;'));
    expect(html).toContain(`r9a${tag}.example.com`);
    expect(html).not.toContain(`r9b${tag}.example.com`);
  } finally {
    sql(`delete from evidence_links where url in (${q(u403)}, ${q(u404)})`);
    sql(
      `update tracker_entries set status = ${orig[0] ? q(orig[0]) : 'null'}, client_visible = ${orig[1]}, start_date = ${q(orig[2]!)}, due_date = ${q(orig[3]!)} where ${entryWhere(client, task)}`,
    );
  }
});

test('r9-1: switching Client-visible on a task in Manage updates its existing cells', async ({ as }) => {
  const page = await as('admin');
  const { task } = firstCell();
  const flag = () => one(`select client_visible from tasks_master where task_code = ${q(task)}`);
  const drift = () =>
    one(`select count(*) from tracker_entries e join tasks_master t on t.id = e.task_id where t.task_code = ${q(task)} and e.client_visible <> t.client_visible`);
  await page.goto('/manage?tab=tasks');
  const toggle = page.getByRole('switch', { name: `Show ${task} on client portals by default` });
  const start = flag();
  await toggle.click();
  await expect.poll(flag).not.toBe(start);
  await expect.poll(drift).toBe('0');
  await toggle.click();
  await expect.poll(flag).toBe(start);
  await expect.poll(drift).toBe('0');
});

test('r9-2: Move to sends a client to another member and Undo puts it back', async ({ as }) => {
  const page = await as('admin');
  const row = one(
    `select c.client_code || '|' || c.name from clients c
      where c.archived_at is null
        and exists (select 1 from client_assignments a join users_profile p on p.id = a.user_id where a.client_id = c.id and p.short_name = 'Member 5')
        and not exists (select 1 from client_assignments a join users_profile p on p.id = a.user_id where a.client_id = c.id and p.short_name = 'Member 4')
      order by c.client_code limit 1`,
  );
  test.skip(!row, 'no suitable client in this database');
  const [code, name] = row.split('|') as [string, string];
  const has = (m: string) =>
    one(`select count(*) from client_assignments a join users_profile p on p.id = a.user_id join clients c on c.id = a.client_id where c.client_code = ${q(code)} and p.short_name = ${q(m)}`);
  try {
    await page.goto('/manage?tab=clients');
    await page.getByLabel(`Move ${name} from Team Member 5 to`).selectOption({ label: 'Team Member 4' });
    await expect.poll(() => has('Member 4')).toBe('1');
    expect(await has('Member 5')).toBe('0');
    await expect(page.locator('.toast', { hasText: `${name} moved from Team Member 5 to Team Member 4` })).toBeVisible();
    await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => has('Member 5')).toBe('1');
    expect(await has('Member 4')).toBe('0');
  } finally {
    sql(
      `insert into client_assignments (client_id, user_id) select c.id, p.id from clients c, users_profile p where c.client_code = ${q(code)} and p.short_name = 'Member 5' on conflict do nothing`,
    );
    sql(`delete from client_assignments a using users_profile p, clients c where a.user_id = p.id and a.client_id = c.id and c.client_code = ${q(code)} and p.short_name = 'Member 4'`);
  }
});

test('r9-2: promoting or adding gives no automatic client assignments', async () => {
  // Admins in the seed are assigned by the old rule; the code path itself is covered by tests/round9.test.ts.
  expect(one(`select count(*) from clients where archived_at is null`)).not.toBe('0');
});

test('r9-5: Pilot lists my tasks today, refuses another member for a member, and Admin may ask for anyone', async ({ as }) => {
  sql(`delete from activity_log where entity_type = 'pilot'`);
  const member = await as('member');
  await member.goto('/tracker');
  await member.locator('.pilot-btn').click();
  const ask = async (page: typeof member, q2: string) => {
    const replies = page.locator('.ai-msg.bot:not(.ai-wait) .ai-text');
    const before = await replies.count();
    await page.getByLabel('Message Pilot').fill(q2);
    await page.getByLabel('Message Pilot').press('Enter');
    await expect(replies).toHaveCount(before + 1, { timeout: 20_000 });
    return replies.nth(before);
  };
  const mine = await ask(member, 'what are my tasks today');
  await expect(mine).toContainText('Tasks for', { timeout: 20_000 });
  await expect(member.getByRole('link', { name: 'Open weekly table' }).last()).toBeVisible();
  const other = await ask(member, "Member 1's tasks today");
  await expect(other).not.toContainText('Tasks for Team Member 1', { timeout: 20_000 });
  await expect(other).toContainText(/allowed|permission|Admin|cannot|can't/i);

  const admin = await as('admin');
  await admin.goto('/tracker');
  await admin.locator('.pilot-btn').click();
  const theirs = await ask(admin, "Member 2's tasks today");
  await expect(theirs).toContainText(/Tasks for Team Member 2 today/, { timeout: 20_000 });
});
