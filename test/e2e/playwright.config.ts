import { defineConfig, devices } from '@playwright/test'

// Real builds of test/e2e/app in every render mode, opened in Chromium. Needs no network: Stripe.js
// is a stub (fixtures.ts) and the Stripe API is a local server. Run it with `pnpm test:e2e`.
export default defineConfig({
  testDir: '.',
  outputDir: '.tmp/results',
  globalSetup: './setup.ts',
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  forbidOnly: !!process.env.CI,
  // A test that only passes sometimes is a failure
  retries: 0,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    trace: 'retain-on-failure',
  },
})
