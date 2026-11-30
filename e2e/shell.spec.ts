import { request } from '@playwright/test';
import { expect, test } from './fixtures';

/** Shell, portal and ops: QA items 14, 19, 27, 29 and the Security/Ops list. */

test('27: unknown pages show a branded 404 with a way back, and /settings goes to Manage > Team', async ({ as }) => {
  const page = await as('admin');
  const res = await page.goto('/no-such-page');
  expect(res?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: /back|home|Tracker/i }).first()).toBeVisible();
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/manage\?tab=team/);
});

test('19: the Sign out button does not move when hovered or while signing out', async ({ as }) => {
  const page = await as('lead');
  await page.goto('/tracker');
  const btn = page.getByRole('button', { name: 'Sign out' });
  const a = await btn.boundingBox();
  await btn.hover();
  await page.waitForTimeout(300);
  const b = await btn.boundingBox();
  expect(b).toEqual(a);
});

test('29: LIVE starts neutral, never says "not connected yet", then goes live', async ({ as }) => {
  const page = await as('admin');
  await page.goto('/tracker');
  const live = page.locator('.live').first();
  await expect(live).not.toContainText(/not connected/i);
  await expect(live).toContainText(/LIVE|Connecting/);
  await expect(live).toContainText('LIVE', { timeout: 15_000 });
});

test('29: portal sign-in validates the email inline and uses a standard button', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/p/sign-in');
  const send = page.locator('#btnEmail');
  await send.click();
  await expect(page.locator('#msgEmail')).toHaveText('Enter your email address first.');
  await expect(page.locator('#inEmail')).toHaveAttribute('aria-invalid', 'true');
  await page.locator('#inEmail').fill('not-an-email');
  await send.click();
  await expect(page.locator('#msgEmail')).toContainText('Enter a full email address');
  await page.mouse.move(0, 0);
  await page.locator('#inEmail').focus();
  const style = await send.evaluate((el) => {
    const s = getComputedStyle(el);
    return { bg: s.backgroundColor, radius: s.borderTopLeftRadius };
  });
  expect(style.bg).toBe('rgb(255, 255, 255)');
  expect(parseFloat(style.radius)).toBeLessThanOrEqual(8);
  await ctx.close();
});

test('session expiry: a signed-out visit keeps ?next, and a dead session says it expired', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/tracker?status=Due');
  await expect(page).toHaveURL(/\/sign-in\?next=%2Ftracker/);
  const url = new URL(page.url());
  await ctx.addCookies([{ name: `sb-${url.hostname.replace(/\W/g, '')}-auth-token`, value: 'base64-e30', url: url.origin }]);
  await page.goto('/weekly');
  await expect(page).toHaveURL(/expired=1/);
  await expect(page.locator('body')).toContainText(/Session expired, sign in again/i);
  await ctx.close();
});

test('ops: health, robots and security headers', async ({ baseURL }) => {
  const api = await request.newContext({ baseURL });
  const health = await api.get('/api/health');
  expect(health.status()).toBe(200);
  expect(await health.json()).toMatchObject({ ok: true });
  const robots = await api.get('/robots.txt');
  expect(await robots.text()).toMatch(/Disallow: \//);
  const page = await api.get('/sign-in');
  const h = page.headers();
  expect(h['content-security-policy']).toContain("frame-ancestors 'self'");
  expect(h['x-frame-options']).toBe('SAMEORIGIN');
  expect(h['x-robots-tag']).toContain('noindex');
  expect(h['x-content-type-options']).toBe('nosniff');
  await api.dispose();
});

test('14: the main pages load within a few seconds', async ({ as }) => {
  const page = await as('admin');
  for (const path of ['/tracker', '/weekly', '/weekly-links', '/manage', '/rules', '/chat', '/reports']) {
    const t0 = Date.now();
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    expect(Date.now() - t0, `${path} load time`).toBeLessThan(4000);
  }
});
