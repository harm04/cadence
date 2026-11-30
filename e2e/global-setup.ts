import { chromium, type FullConfig } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { ACCOUNTS, authFile, type Who } from './env';

/** Signs in each test account once and saves the session for the specs. */
export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0]!.use.baseURL!;
  const browser = await chromium.launch();
  for (const who of Object.keys(ACCOUNTS) as Who[]) {
    const { email, password } = ACCOUNTS[who];
    if (!email || !password) throw new Error(`Set the ${who} test account in .env.local (see README, End-to-end tests).`);
    const page = await browser.newPage();
    await page.goto(`${baseURL}/sign-in`);
    await page.fill('input[type=email]', email);
    await page.fill('input[type=password]', password);
    await Promise.all([page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 30_000 }), page.click('button[type=submit]')]);
    mkdirSync(dirname(authFile(who)), { recursive: true });
    await page.context().storageState({ path: authFile(who) });
    await page.close();
  }
  await browser.close();
}
