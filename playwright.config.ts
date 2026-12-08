import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests (QA round 1). They sign in as real seeded users and change
 * data, so run them only against a LOCAL Supabase with the demo seed loaded
 * (see README, "End-to-end tests"). Never point them at production.
 */
const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:3000';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  globalSetup: './e2e/global-setup.ts',
  use: {
    ...devices['Desktop Chrome'],
    baseURL,
    trace: 'off',
    viewport: { width: 1440, height: 900 },
  },
  ...(process.env.E2E_BASE_URL
    ? {}
    : {
        webServer: [
          // A fake Resend, so the Hiring tests never send real email.
          { command: 'node e2e/mock-resend.mjs', url: 'http://127.0.0.1:4010/__log', reuseExistingServer: true, timeout: 30_000 },
          // A fake SMTP server for the Google SMTP sender.
          { command: 'node e2e/mock-smtp.mjs', url: 'http://127.0.0.1:4026/__log', reuseExistingServer: true, timeout: 30_000 },
          { command: 'npm run start', url: `${baseURL}/api/health`, reuseExistingServer: true, timeout: 120_000, env: { RESEND_API_URL: 'http://127.0.0.1:4010', HIRING_SMTP_HOST_OVERRIDE: '127.0.0.1', HIRING_SMTP_PORT_OVERRIDE: '4025' } },
        ],
      }),
});
