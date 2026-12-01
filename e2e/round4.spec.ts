import { expect, test, toast } from './fixtures';
import { byValue } from './fixtures';
import { one, q, sql, uid } from './db';

/** QA round 4: items 1 to 5. */

test('1: Add client and Add member show inline errors instead of only disabling the button', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/manage?tab=clients');
  await page.getByRole('button', { name: '+ Add client' }).click();
  const dlg = page.getByRole('dialog', { name: 'Add client' });
  const add = dlg.getByRole('button', { name: 'Add client' });
  await expect(add).toBeEnabled();
  await add.click();
  await expect(dlg.locator('.err')).toContainText('Name the client.');
  await dlg.getByLabel('Client name').fill('x'.repeat(120));
  await expect(dlg.locator('.err')).toContainText('Max 120 characters');
  await dlg.getByRole('button', { name: 'Cancel' }).click();

  await page.goto('/manage?tab=team');
  await page.getByRole('button', { name: '+ Add member' }).click();
  const m = page.getByRole('dialog', { name: 'Add a team member' });
  await m.getByRole('button', { name: 'Add member' }).click();
  await expect(m.locator('.err').first()).toContainText('Enter a name.');
  await expect(m.locator('.err').nth(1)).toContainText('Enter a valid email');
  await m.getByLabel('Full name').fill('y'.repeat(80));
  await expect(m.locator('.err').first()).toContainText('Max 80 characters');
  await m.getByLabel(/Work email/).fill('nope');
  await expect(m.locator('.err').last()).toHaveText('Enter a valid email');
});

test('1: a bad portal email shows the popover, and a second bad entry shows it again', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/manage?tab=clients');
  const cell = page.locator('#mClients tbody tr').first().getByLabel(/^Portal email of/);
  for (const bad of ['nope', 'still-bad']) {
    await cell.fill(bad);
    await cell.press('Enter');
    await expect(page.locator('.cell-err')).toContainText('valid email');
    await expect(page.locator('.cell-err')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.cell-err')).toHaveCount(0);
  }
});

test('1: the same invalid day entered twice shows the popover both times', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/manage?tab=tasks');
  const code = (await page.locator('#mTasks tbody tr').first().locator('td:nth-child(3)').innerText()).trim();
  const cell = page.getByLabel(`Start day of ${code}`);
  for (let i = 0; i < 3; i++) {
    await cell.fill('-3');
    await cell.press('Enter');
    await expect(page.locator('.cell-err')).toBeVisible();
    await page.mouse.click(5, 5);
    await page.keyboard.press('Escape');
    await expect(page.locator('.cell-err')).toHaveCount(0);
  }
  // Without dismissing between: the message must still be visible after the second entry.
  await cell.fill('-3');
  await cell.press('Enter');
  await cell.fill('-4');
  await cell.press('Enter');
  await expect(page.locator('.cell-err')).toBeVisible();
});

test('2: a 120 character name without spaces wraps in the dialog and the toast, and Undo stays visible', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/manage?tab=clients');
  const name = (uid() + 'W'.repeat(120)).slice(0, 120);
  await page.getByRole('button', { name: '+ Add client' }).click();
  await page.getByRole('dialog').getByLabel('Client name').fill(name);
  await page.getByRole('dialog').getByRole('button', { name: 'Add client' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();

  await page.getByRole('button', { name: `Archive ${name}` }).click();
  const confirm = page.getByRole('dialog');
  const box = await confirm.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
  expect(box.sw).toBeLessThanOrEqual(box.cw);
  const parts = await confirm.locator('.modal-h, .modal-b').evaluateAll((els) => els.map((e) => e.scrollWidth - e.clientWidth));
  for (const p of parts) expect(p).toBeLessThanOrEqual(0);
  await confirm.getByRole('button', { name: 'Archive' }).click();
  await expect(confirm).toBeHidden();

  const undo = toast(page).getByRole('button', { name: 'Undo' });
  await expect(undo).toBeVisible();
  const b = await undo.boundingBox();
  const t = await toast(page).boundingBox();
  const vw = page.viewportSize()!.width;
  expect(b!.x + b!.width).toBeLessThanOrEqual(vw);
  expect(b!.x + b!.width).toBeLessThanOrEqual(t!.x + t!.width + 1);
  await undo.click();
  await expect(byValue(page.locator('#mClients'), name)).toHaveCount(1);
  await page.getByRole('button', { name: `Archive ${name}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
  expect(one(`select archived_at is not null from clients where name = ${q(name)}`)).toBe('t');
});

test('3: closing a dialog by clicking outside returns focus to the trigger, like Escape', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/manage?tab=clients');
  const trigger = page.getByRole('button', { name: '+ Add client' });
  await trigger.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  // The Close button and Cancel return focus too.
  await trigger.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect(trigger).toBeFocused();
});

test('4: Test beside a saved key shows OK or the HTTP status next to the button', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/manage?tab=team');
  const btn = page.getByRole('button', { name: 'Test' }).first();
  test.skip((await btn.count()) === 0, 'no AI key saved in this database');
  await btn.click();
  await expect(page.locator('[data-testid^="test-result-"]').first()).toContainText(/OK|HTTP \d+|No reply/, { timeout: 30_000 });
});

test('5: the chat header wraps at a narrow width and keeps every control visible', async ({ as }) => {
  const page = await as('admin');
  await page.setViewportSize({ width: 960, height: 800 });
  await page.goto('/chat');
  for (const w of [960, 760, 640]) {
    await page.setViewportSize({ width: w, height: 800 });
    for (const name of [/Sound (on|off)/, 'Test chime']) {
      const b = page.getByRole('button', { name });
      await expect(b).toBeVisible();
      const r = await b.boundingBox();
      expect(r!.x).toBeGreaterThanOrEqual(0);
      expect(r!.x + r!.width).toBeLessThanOrEqual(w);
    }
    const head = await page.locator('.chead').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(head).toBeLessThanOrEqual(0);
  }
});

test('6: Copy portal link copies origin/p with the email, is disabled without one, and the gate prefills it', async ({ as, baseURL }) => {
  const page = await as('admin');
  await page.goto('/manage?tab=clients');
  const row = page.locator('#mClients tbody tr').first();
  const btn = row.getByRole('button', { name: /Copy portal link/ });
  const email = await row.getByLabel(/^Portal email of/).inputValue();
  if (!email) {
    await expect(btn).toBeDisabled();
    await row.getByLabel(/^Portal email of/).fill('portal-link@client.test');
    await row.getByLabel(/^Portal email of/).press('Enter');
    await expect(btn).toBeEnabled();
  }
  const used = (await row.getByLabel(/^Portal email of/).inputValue()) || 'portal-link@client.test';
  await btn.click();
  await expect(toast(page)).toContainText('Portal link copied');
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toBe(`${new URL(baseURL!).origin}/p?email=${encodeURIComponent(used)}`);

  // A signed-out visitor following the link lands on sign-in with the email filled in.
  const anon = await page.context().browser()!.newContext();
  const p2 = await anon.newPage();
  await p2.goto(text);
  await expect(p2.locator('#inEmail')).toHaveValue(used);
  await anon.close();

  await page.goto('/portal-preview');
  await expect(page.getByTestId('portal-link')).toContainText('/p');
});

test('7: the copy button is a compact icon and the email keeps the room', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/manage?tab=clients');
  const row = page.locator('#mClients tbody tr').first();
  const btn = row.getByRole('button', { name: /Copy portal link/ });
  const b = await btn.boundingBox();
  expect(b!.width).toBeLessThanOrEqual(36);
  await expect(btn).toHaveText('');
  const inp = await row.getByLabel(/^Portal email of/).boundingBox();
  expect(inp!.width).toBeGreaterThan(b!.width * 3);
  const tip = await btn.locator('xpath=..').getAttribute('title');
  expect(tip === 'Copy portal link' || tip === 'Add a portal email to enable').toBe(true);
});

test('8: Pilot answers how-to questions with the walkthrough', async ({ as }) => {
  sql(`delete from activity_log where entity_type = 'pilot'`); // the 20 per 10 minutes limit counts earlier runs
  const page = await as('admin');
  await page.goto('/today');
  for (const q of ['how to use cadence', 'help', 'what can I do here', 'getting started']) {
    const res = await page.request.post('/api/pilot', { data: { message: q, page: '/today' } });
    const body = (await res.json()) as { reply: string };
    expect(body.reply, q).toContain('Tracker');
    expect(body.reply, q).toContain('Ops & playbook');
    expect(body.reply, q).not.toContain('I can answer from Cadence data');
  }
});

test('9: a staff email cannot be a client portal email, and nothing is sent or stored for it', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/manage?tab=clients');
  const row = page.locator('#mClients tbody tr').first();
  const staff = one(`select work_email from users_profile where work_email is not null limit 1`);
  const cell = row.getByLabel(/^Portal email of/);
  await cell.fill(staff);
  await cell.press('Enter');
  await expect(page.locator('.cell-err')).toContainText('belongs to a team member');
  expect(one(`select count(*) from clients where lower(portal_email) = lower(${q(staff)})`)).toBe('0');

  // Older data: a staff email already stored on a client disables Copy portal link, with the reason as its tooltip.
  const id = one(`select id from clients where archived_at is null order by client_code desc limit 1`);
  const before = one(`select coalesce(portal_email, '') from clients where id = '${id}'`);
  sql(`update clients set portal_email = ${q(staff)} where id = '${id}'`);
  try {
    await page.reload();
    const btn = page.locator('#mClients tbody tr').first().getByRole('button', { name: /Copy portal link/ });
    await expect(btn).toBeDisabled();
    await expect(btn.locator('xpath=..')).toHaveAttribute('title', "This email belongs to a team member. Use the client's own email.");
  } finally {
    sql(`update clients set portal_email = ${before ? q(before) : 'null'} where id = '${id}'`);
  }
  expect(one(`select count(*) from client_portal_users u join users_profile p on p.id = u.auth_user_id`)).toBe('0');
});

test('10: a signed-in staff session opening a portal link lands on the gate with the email filled in', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/p?email=owner%40client.test');
  await expect(page).toHaveURL(/\/p\/sign-in\?email=owner%40client\.test/);
  await expect(page.locator('#inEmail')).toHaveValue('owner@client.test');
});

test('11: a pasted code with spaces becomes 6 digits in the code box', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/p/sign-in');
  await page.evaluate(() => {
    const el = document.getElementById('inCode') as HTMLInputElement;
    el.hidden = false;
    el.value = ' 123 456 ';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(page.locator('#inCode')).toHaveValue('123456');
  await ctx.close();
});

test('r7-1: typing When sets Start and End, and bad text shows the accepted forms', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/manage?tab=tasks');
  const row = page.locator('#mTasks tbody tr').first();
  const code = (await row.locator('td:nth-child(3)').innerText()).trim();
  const was = sql(`select when_rule || '|' || offset_days || '|' || offset_end_days from tasks_master where task_code = ${q(code)}`)[0]!;
  const when = page.getByLabel(`When for ${code}`);
  try {
    await when.fill('Days 31-40 after onboarding');
    await when.press('Enter');
    await expect(page.getByLabel(`Start day of ${code}`)).toHaveValue('30');
    await expect(page.getByLabel(`End day of ${code}`)).toHaveValue('39');
    await expect
      .poll(() => one(`select offset_days || ',' || offset_end_days from tasks_master where task_code = ${q(code)}`))
      .toBe('30,39');
    await when.fill('By Day 12');
    await when.press('Enter');
    await expect(page.getByLabel(`End day of ${code}`)).toHaveValue('11');
    await when.fill('whenever');
    await when.press('Enter');
    await expect(page.locator('.cell-err')).toContainText('Days 31-40');
    await expect(when).toHaveValue('By Day 12');
    // Changing End rewrites When.
    const end = page.getByLabel(`End day of ${code}`);
    await end.fill('20');
    await end.press('Enter');
    await expect(when).toHaveValue('Days 1-21');
  } finally {
    const [w, a, b] = was.split('|');
    sql(`update tasks_master set when_rule = ${q(w!)}, offset_days = ${a}, offset_end_days = ${b} where task_code = ${q(code)}`);
  }
});

test('r7-4/5, r8-1: newest client first; no link columns in Manage; links set in Client 360', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/manage?tab=clients');
  const codes = (await page.locator('#mClients tbody tr td:nth-child(1)').allInnerTexts()).map((c) => c.trim());
  expect([...codes].sort().reverse()).toEqual(codes);
  expect(codes[0]).toBe(one(`select max(client_code) from clients where archived_at is null`));
  await expect(page.locator('#mClients .grip')).toHaveCount(0);

  // Round 8: Manage has no Data sheet or Drive folder, in the table or in Add client.
  await expect(page.locator('#mClients thead')).not.toContainText(/Data sheet|Drive folder/);
  await expect(page.getByLabel(/^Data sheet link of/)).toHaveCount(0);
  await expect(page.getByLabel(/^Drive folder link of/)).toHaveCount(0);
  await page.getByRole('button', { name: '+ Add client' }).click();
  await expect(page.getByRole('dialog', { name: 'Add client' })).not.toContainText(/Data sheet|Drive folder/);
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  const id = one(`select id from clients where client_code = ${q(codes[0]!)}`);
  const before = one(`select coalesce(sheet_url,'') || '|' || coalesce(drive_url,'') from clients where id = '${id}'`);
  try {
    sql(`update clients set sheet_url = null, drive_url = null where id = '${id}'`);
    await page.goto(`/clients/${codes[0]}`);
    // https only, with an inline error.
    await page.getByRole('button', { name: 'Set Data sheet link' }).click();
    await page.getByLabel('Data sheet link').fill('http://insecure.example.test/x');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('.err')).toContainText('https://');
    await page.getByLabel('Data sheet link').fill('https://sheet.example.test/d/1');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => one(`select sheet_url from clients where id = '${id}'`)).toBe('https://sheet.example.test/d/1');
    await page.getByRole('button', { name: 'Set Drive folder link' }).click();
    await page.getByLabel('Drive folder link').fill('https://drive.example.test/f/1');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => one(`select drive_url from clients where id = '${id}'`)).toBe('https://drive.example.test/f/1');

    const link = page.getByRole('link', { name: /sheet.example.test/ });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('target', '_blank');
    await page.getByRole('button', { name: 'Change Data sheet link' }).click();
    await page.getByLabel('Data sheet link').fill('https://sheet.example.test/d/2');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => one(`select sheet_url from clients where id = '${id}'`)).toBe('https://sheet.example.test/d/2');
  } finally {
    const [a, b] = before.split('|');
    sql(`update clients set sheet_url = ${a ? q(a) : 'null'}, drive_url = ${b ? q(b) : 'null'} where id = '${id}'`);
  }
});

test('r7-6: removing an assignment offers Undo without a dialog', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/manage?tab=clients');
  const chip = page.locator('#mClients .achip button').first();
  test.skip((await chip.count()) === 0, 'no assigned members');
  const label = (await chip.getAttribute('aria-label'))!;
  await chip.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const t = toast(page);
  await expect(t).toContainText('removed from');
  await t.getByRole('button', { name: 'Undo' }).click();
  await expect(toast(page)).toContainText('assigned to');
  await expect(page.getByRole('button', { name: label }).first()).toBeVisible();
});

test('r7-2: the desktop notification banner asks once and remembers', async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: (await import('./env')).authFile('admin'), viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto('/tracker');
  const banner = page.getByRole('region', { name: 'Desktop notifications' });
  const permission = await page.evaluate(() => Notification.permission);
  if (permission === 'default') {
    await expect(banner).toContainText('Turn on desktop notifications for new chat messages');
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await expect(banner).toHaveCount(0);
    await page.reload();
    await expect(banner).toHaveCount(0);
  } else {
    await expect(banner).toHaveCount(0);
  }
  await ctx.close();
});

test('r7b: the unassign Undo toast stays for about 8 seconds', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/manage?tab=clients');
  const chip = page.locator('#mClients .achip button').first();
  test.skip((await chip.count()) === 0, 'no assigned members');
  await chip.click();
  const undo = toast(page).getByRole('button', { name: 'Undo' });
  await expect(undo).toBeVisible();
  await page.waitForTimeout(6500);
  await expect(undo).toBeVisible();
  await undo.click();
  await expect(toast(page)).toContainText('assigned to');
});

test('r7b: the Test result line does not move the row below', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/manage?tab=team');
  const lines = page.locator('[data-testid^="test-result-"]');
  test.skip((await lines.count()) === 0, 'no AI key rows');
  const h = await lines.first().boundingBox();
  expect(h!.height).toBeGreaterThanOrEqual(15);
});

test('r8-2: the chat landing page never shows the old empty box', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/chat');
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}/);
  await expect(page.getByLabel('Conversations')).toContainText('Direct messages');
});

test('r8-2: a member in no channel and no DM sees the chat shell with the Direct messages list', async ({ as }) => {
  const { ACCOUNTS } = await import('./env');
  const member = one(`select id from users_profile where work_email = ${q(ACCOUNTS.member.email)}`);
  const saved = sql(`select channel_id || ',' || last_read_at from chat_members where user_id = '${member}'`);
  try {
    sql(`delete from chat_members where user_id = '${member}'`);
    const page = await as('member');
    await page.goto('/chat');
    await expect(page.getByLabel('Conversations')).toContainText('Direct messages');
    await expect(page.getByText('Pick a channel or a teammate to start.')).toBeVisible();
    await expect(page.getByText('You are not in any channel yet')).toHaveCount(0);
  } finally {
    for (const row of saved) {
      const [ch, at] = row.split(',');
      sql(`insert into chat_members (channel_id, user_id, last_read_at) values ('${ch}', '${member}', '${at}') on conflict do nothing`);
    }
  }
});

test('r8-2: a member with only a direct message lands in it and can reply', async ({ as }) => {
  const { ACCOUNTS } = await import('./env');
  const member = one(`select id from users_profile where work_email = ${q(ACCOUNTS.member.email)}`);
  const other = one(`select id from users_profile where id <> '${member}' and is_active order by sort_order limit 1`);
  const saved = sql(`select channel_id || ',' || last_read_at from chat_members where user_id = '${member}'`);
  const dm = one(`insert into chat_channels (name, is_dm, is_group) values (null, true, false) returning id`);
  try {
    sql(`delete from chat_members where user_id = '${member}'`);
    sql(`insert into chat_members (channel_id, user_id) values ('${dm}', '${member}'), ('${dm}', '${other}')`);
    sql(`insert into chat_messages (channel_id, sender_id, body) values ('${dm}', '${other}', 'hello from the other side')`);
    const page = await as('member');
    await page.goto('/chat');
    await expect(page).toHaveURL(new RegExp(`/chat/${dm}`));
    await expect(page.getByText('hello from the other side')).toBeVisible();
    const box = page.getByRole('textbox').last();
    await box.fill('replying from e2e');
    await box.press('Enter');
    await expect(page.getByText('replying from e2e')).toBeVisible();
  } finally {
    sql(`delete from chat_messages where channel_id = '${dm}'`);
    sql(`delete from chat_members where channel_id = '${dm}'`);
    sql(`delete from chat_channels where id = '${dm}'`);
    for (const row of saved) {
      const [ch, at] = row.split(',');
      sql(`insert into chat_members (channel_id, user_id, last_read_at) values ('${ch}', '${member}', '${at}') on conflict do nothing`);
    }
  }
});

test('r8b: add and remove a service in Manage, see it in Client 360', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/manage?tab=clients');
  const row = page.locator('#mClients tbody tr').first();
  const code = (await row.locator('td').first().innerText()).trim();
  const id = one(`select id from clients where client_code = ${q(code)}`);
  const before = one(`select services::text from clients where id = '${id}'`);
  try {
    sql(`update clients set services = '{}' where id = '${id}'`);
    await page.reload();
    const r = page.locator('#mClients tbody tr').first();
    await r.getByLabel(/^Add a service to/).selectOption('Meta Ads');
    await expect(r.locator('.achip', { hasText: 'Meta Ads' })).toBeVisible();
    await expect.poll(() => one(`select services::text from clients where id = '${id}'`)).toBe('{"Meta Ads"}');
    await page.goto(`/clients/${code}`);
    await expect(page.locator('.achip', { hasText: 'Meta Ads' })).toBeVisible();
    await page.goto('/manage?tab=clients');
    await page.locator('#mClients tbody tr').first().getByRole('button', { name: /^Remove Meta Ads from/ }).click();
    await expect.poll(() => one(`select services::text from clients where id = '${id}'`)).toBe('{}');
  } finally {
    sql(`update clients set services = '${before}' where id = '${id}'`);
  }
});
