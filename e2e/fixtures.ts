import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { authFile, type Who } from './env';

/**
 * `as(who)` opens a page signed in as that account. Every page fails the test
 * on an uncaught error, so a broken screen can never pass quietly.
 */
export const test = base.extend<{ as: (who: Who) => Promise<Page> }>({
  as: async ({ browser }, provide) => {
    const pages: Page[] = [];
    const errors: string[] = [];
    await provide(async (who) => {
      const ctx = await browser.newContext({ storageState: authFile(who), viewport: { width: 1440, height: 900 } });
      await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      pages.push(page);
      return page;
    });
    for (const p of pages) await p.context().close();
    expect(errors, 'uncaught page errors').toEqual([]);
  },
});

export { expect };

/** The latest toast text. */
export const toast = (page: Page) => page.locator('.toasts .toast').last();

/** Inputs whose value is exactly this text (edit cells render it as the value attribute). */
export const byValue = (scope: Page | Locator, value: string) => scope.locator(`input[value="${value.replace(/"/g, '\\"')}"]`);
